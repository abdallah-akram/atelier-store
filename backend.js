// Store dashboard backend. Run with: nodemon backend.js
require("dotenv").config({ quiet: true });
const express = require("express");
const path = require("path");
const mongoose = require("mongoose");
const connectDB = require("./db");
const { User, Product, Order, SiteRating, StockOpLedger } = require("./models");

const app = express();
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  if (process.env.NODE_ENV === "production" || req.headers["x-forwarded-proto"] === "https")
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
});
const PORT = process.env.PORT || 3000;
// Parse JSON before the /api database gate so malformed JSON is rejected
// by the global error handler instead of reaching the database first.
// The 4mb limit lets the dashboard upload a product image from the device
// while staying under Vercel's 4.5 MB serverless request limit (base64
// inflates image data by about a third, so the client caps images at 2.8 MB).
app.use(express.json({ limit: "4mb" }));
let dbReady = null;
let lastCheckoutRecovery = 0;
app.use("/api", async (req, res, next) => {
  try {
    if (!dbReady)
      dbReady = connectDB().then(() =>
        // Wait for indexes (incl. the unique clientCheckoutKey index)
        // before serving traffic: on a fresh database, concurrent
        // checkouts with the same key could otherwise both insert
        // before the unique index exists.
        Promise.all([User.init(), Product.init(), Order.init(), SiteRating.init(), StockOpLedger.init()]),
      );
    await dbReady;
    // Opportunistic recovery sweep (throttled): serverless instances may
    // never run main()'s interval, so live traffic also resumes any
    // interrupted checkout journal. Fire-and-forget; claims + tokens
    // make concurrent sweeps safe.
    if (Date.now() - lastCheckoutRecovery > 60 * 1000) {
      lastCheckoutRecovery = Date.now();
      recoverCheckoutOrders().catch((err) =>
        console.error("Checkout recovery failed", err.message));
    }
    next();
  } catch (err) {
    dbReady = null;
    res.status(500).json({ error: "Database connection failed" });
  }
});
// Public static files are mounted after the /admin guard below. There is
// deliberately no public/admin/ copy: on Vercel a static file there would
// be served ahead of Express and bypass the guard, so admin/orders.html
// is only reachable through the guarded /admin static mount.

// ===== Admin security: password + signed session cookie =====
const crypto = require("crypto");
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || "admin";
// Stable across serverless instances/restarts so logins survive refresh
const SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET) throw new Error("SESSION_SECRET environment variable is required");
const sign = (v) =>
  crypto.createHmac("sha256", SESSION_SECRET).update(v).digest("hex");
const makeToken = () => {
  const exp = Date.now() + 12 * 60 * 60 * 1000;
  return exp + "." + sign(String(exp));
};
const validToken = (t) => {
  if (!t) return false;
  const [exp, sig] = t.split(".");
  return Number(exp) > Date.now() && sig === sign(exp);
};
const cookies = (req) =>
  Object.fromEntries(
    (req.headers.cookie || "")
      .split(";")
      .map((c) => c.trim().split("=").map(decodeURIComponent))
      .filter((x) => x[0]),
  );
const isAdmin = (req) => validToken(cookies(req).admin_session);
const sha256 = (v) => crypto.createHash("sha256").update(String(v)).digest();
const safeEqual = (a, b) => crypto.timingSafeEqual(sha256(a), sha256(b));
// Simple in-memory login throttle: 10 failed tries per IP per 15 minutes
const loginFails = new Map();
const loginBlocked = (ip) => {
  const rec = loginFails.get(ip);
  return rec && rec.count >= 10 && Date.now() - rec.first < 15 * 60 * 1000;
};
const noteLoginFail = (ip) => {
  const rec = loginFails.get(ip);
  if (!rec || Date.now() - rec.first >= 15 * 60 * 1000)
    loginFails.set(ip, { count: 1, first: Date.now() });
  else rec.count++;
};
const requireAdmin = (req, res, next) =>
  isAdmin(req) ? next() : res.status(401).json({ error: "Unauthorized" });
// Small in-memory limiter for credential endpoints (per IP + route).
const rateBuckets = new Map();
const rateLimit = (key, max, windowMs) => (req, res, next) => {
  const id = key + ":" + req.ip;
  const now = Date.now();
  const rec = rateBuckets.get(id);
  if (!rec || now - rec.first >= windowMs) rateBuckets.set(id, { count: 1, first: now });
  else if (++rec.count > max)
    return res.status(429).json({ error: "Too many attempts. Try again later." });
  next();
};
const cleanText = (v, max = 500) =>
  String(v ?? "").replace(/[<>"\\]/g, "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
// Only same-site return paths may follow a login. Absolute URLs,
// protocol-relative URLs, backslashes and control characters are
// rejected so ?next= can never become an open redirect.
const safeNextPath = (value, fallback = "/index.html") => {
  const raw = String(value || "").trim();
  if (
    !raw ||
    raw.length > 2048 ||
    raw[0] !== "/" ||
    raw.startsWith("//") ||
    raw.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(raw)
  )
    return fallback;
  try {
    const url = new URL(raw, "https://elliot-store.invalid");
    if (
      url.origin !== "https://elliot-store.invalid" ||
      url.pathname === "/login" ||
      url.pathname === "/register"
    )
      return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
};
// Clean login/register paths for the storefront. Preserve a safe
// same-site ?next= so checkout can return to the page/cart after login.
app.get("/login", (req, res) => {
  const next = safeNextPath(req.query.next, "");
  res.redirect(next ? "/account.html?next=" + encodeURIComponent(next) : "/account.html");
});
app.get("/register", (req, res) => {
  const next = safeNextPath(req.query.next, "");
  res.redirect(
    next
      ? "/account.html?next=" + encodeURIComponent(next) + "#register"
      : "/account.html#register",
  );
});

app.get("/admin/login", (req, res) => {
  // No auto-redirect when a cookie exists: dashboard script may bounce
  // back here, which caused ERR_TOO_MANY_REDIRECTS. Show form instead.
  res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Admin Login — ELLIOT STORE</title><link rel="icon" type="image/png" sizes="64x64" href="/favicon.png?v=cream1"><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet"><style>
*{box-sizing:border-box}body{font-family:Inter,Arial,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;padding:40px 20px;background:url("/images/hero-formal.jpg") center/cover no-repeat;position:relative}
body::before{content:"";position:fixed;inset:0;background:linear-gradient(90deg,rgba(24,16,10,.78),rgba(24,16,10,.45) 55%,rgba(24,16,10,.25))}
.shell{position:relative;width:min(1020px,100%);display:grid;grid-template-columns:1.05fr .95fr;background:#fffaf2;border-radius:22px;overflow:hidden;box-shadow:0 30px 70px rgba(0,0,0,.35)}
.photo{position:relative;min-height:540px;background:url("/images/hero-semi-formal.jpg") center 12%/cover no-repeat}
.photo::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,transparent 35%,rgba(24,16,10,.82))}
.photo-copy{position:absolute;left:34px;right:34px;bottom:32px;z-index:1;color:#fff}
.photo-copy h2{font-family:Fraunces,Georgia,serif;font-size:38px;line-height:1.1;margin:0 0 10px}
.photo-copy p{margin:0;opacity:.88;line-height:1.6}
.panel{padding:42px 40px;display:flex;flex-direction:column;justify-content:center}
.eyebrow{color:#b4552d;letter-spacing:.14em;text-transform:uppercase;font-size:12px;font-weight:700;margin:0 0 8px}
h1{font-family:Fraunces,Georgia,serif;font-size:36px;margin:0 0 8px}
.sub{color:#6f6152;margin:0 0 24px;line-height:1.6}
form{display:grid;gap:12px}
input{width:100%;padding:13px 14px;border:1px solid #d8cbb8;border-radius:10px;background:#fff;font:inherit}
input:focus{outline:2px solid rgba(180,85,45,.2);border-color:#b4552d}
button{width:100%;padding:14px;border:0;border-radius:10px;background:#b4552d;color:#fff;font:inherit;font-weight:700;cursor:pointer}
button:hover{background:#9c4825}
.perks{display:grid;gap:8px;margin-top:26px;padding-top:20px;border-top:1px solid #e4d8c4;color:#6f6152;font-size:14px}
@media(max-width:820px){.shell{grid-template-columns:1fr}.photo{min-height:220px}.panel{padding:30px 24px}}
</style></head><body>
<div class="shell">
<div class="photo"><div class="photo-copy"><h2>Store dashboard,<br/>under your control.</h2><p>Manage products, prices, stock and customer orders from one place.</p></div></div>
<div class="panel">
<p class="eyebrow"><img src="/thimble-icon.png" alt="" width="372" height="336" style="height:38px;width:auto;vertical-align:-11px;margin-right:9px">ELLIOT STORE · Admin</p>
<h1>Welcome back</h1>
<p class="sub">Log in to the admin dashboard to manage the store.</p>
<form method="post" action="/admin/login">
<input name="username" placeholder="Username" required autofocus autocomplete="username">
<input type="password" name="password" placeholder="Password" required autocomplete="current-password">
<button>Log in</button>
</form>
<div class="perks"><span>332 products in the catalogue</span><span>Orders with customer and delivery details</span><span>Stock updates instantly on the storefront</span></div>
</div></div></body></html>`);
});
app.post(
  "/admin/login",
  express.urlencoded({ extended: false }),
  (req, res) => {
    if (!ADMIN_PASSWORD)
      return res.status(500).send("ADMIN_PASSWORD is not set on the server.");
    if (loginBlocked(req.ip))
      return res.status(429).send("Too many attempts. Try again later.");
    const pass = String(req.body.password || "");
    if (pass.length > 256)
      return res.status(401).send("Wrong password. <a href='/admin/login'>Try again</a>");
    const ok =
      safeEqual(req.body.username || "", ADMIN_USERNAME) &&
      safeEqual(pass, ADMIN_PASSWORD);
    if (!ok) {
      noteLoginFail(req.ip);
      return res
        .status(401)
        .send("Wrong password. <a href='/admin/login'>Try again</a>");
    }
    loginFails.delete(req.ip);
    const secure =
      req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
    res.setHeader(
      "Set-Cookie",
      `admin_session=${makeToken()}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200${secure}`,
    );
    res.redirect("/admin/orders.html");
  },
);
app.post("/admin/logout", (req, res) => {
  res.setHeader("Set-Cookie", "admin_session=; HttpOnly; Path=/; Max-Age=0");
  res.redirect("/");
});
app.get("/admin", (req,res)=> isAdmin(req) ? res.redirect("/admin/orders.html") : res.redirect("/admin/login"));
app.use("/admin", (req, res, next) =>
  isAdmin(req) ? next() : res.redirect("/admin/login"),
);
app.use("/admin", express.static(path.join(__dirname, "admin")));
app.use(express.static(path.join(__dirname, "public"), {
  maxAge: "1d",
  setHeaders: (res, filePath) => {
    if (/\.(?:jpg|jpeg|png|webp|gif|svg|ico)$/i.test(filePath))
      res.setHeader("Cache-Control", "public, max-age=604800");
    else if (/\.(?:css|js)$/i.test(filePath))
      res.setHeader("Cache-Control", "public, max-age=86400");
  },
}));


// ===== Customer accounts: register / login / logout =====
const hashPassword = (password) => {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return salt + ":" + hash;
};
const checkPassword = (password, stored) => {
  const [salt, hash] = String(stored || "").split(":");
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(String(password), salt, 64);
  return crypto.timingSafeEqual(candidate, Buffer.from(hash, "hex"));
};
const makeUserToken = (userId) => {
  const exp = Date.now() + 30 * 24 * 60 * 60 * 1000;
  const payload = userId + "." + exp;
  return payload + "." + sign(payload);
};
const currentUserId = (req) => {
  const token = cookies(req).user_session || "";
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [userId, exp, sig] = parts;
  if (Number(exp) < Date.now() || sig !== sign(userId + "." + exp))
    return null;
  return userId;
};
const setUserCookie = (req, res, userId) => {
  const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `user_session=${makeUserToken(userId)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${secure}`,
  );
};
const publicUser = (u) => ({
  id: u._id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  phone2: u.phone2 || "",
  address: u.address,
  city: u.city,
  avatar: u.avatar || "",
});

app.post("/api/auth/register", rateLimit("register", 10, 60 * 60 * 1000), async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return res.status(400).json({ error: "Enter a valid name and email" });
    if (password.length < 6 || password.length > 256)
      return res
        .status(400)
        .json({ error: "Password must be at least 6 characters" });
    if (await User.findOne({ email }))
      return res
        .status(409)
        .json({ error: "Could not create account" });
    const user = await User.create({
      name,
      email,
      passwordHash: hashPassword(password),
      phone: String(req.body.phone || "").trim(),
    });
    setUserCookie(req, res, user._id);
    res.status(201).json(publicUser(user));
  } catch (err) {
    res.status(400).json({ error: "Invalid request" });
  }
});

app.post("/api/auth/login", rateLimit("customer-login", 20, 15 * 60 * 1000), async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const user = await User.findOne({ email });
  if (String(req.body.password || "").length > 256 || !user || !checkPassword(req.body.password || "", user.passwordHash))
    return res.status(401).json({ error: "Wrong email or password" });
  setUserCookie(req, res, user._id);
  res.json(publicUser(user));
});

app.post("/api/auth/logout", (req, res) => {
  res.setHeader("Set-Cookie", "user_session=; HttpOnly; Path=/; Max-Age=0");
  res.json({ message: "Logged out" });
});

app.get("/api/auth/me", async (req, res) => {
  const userId = currentUserId(req);
  if (!userId) return res.status(401).json({ error: "Not logged in" });
  const user = await User.findById(userId);
  if (!user) return res.status(401).json({ error: "Not logged in" });
  res.json(publicUser(user));
});

// Customer profile: edit details + change password
app.patch("/api/auth/profile", async (req, res) => {
  const userId = currentUserId(req);
  if (!userId) return res.status(401).json({ error: "Not logged in" });
  const user = await User.findById(userId);
  if (!user) return res.status(401).json({ error: "Not logged in" });
  const name = String(req.body.name || "").trim();
  if (!name) return res.status(400).json({ error: "Name is required" });
  user.name = name;
  user.phone = String(req.body.phone || "").trim();
  user.phone2 = String(req.body.phone2 || "").trim();
  user.address = String(req.body.address || "").trim();
  user.city = String(req.body.city || "").trim();
  if (typeof req.body.avatar === "string" && req.body.avatar.length < 300000 &&
      (req.body.avatar === "" || /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(req.body.avatar) || /^https:\/\//i.test(req.body.avatar)))
    user.avatar = req.body.avatar;
  if (req.body.newPassword) {
    if (!checkPassword(req.body.currentPassword || "", user.passwordHash))
      return res.status(401).json({ error: "Current password is wrong" });
    if (String(req.body.newPassword).length < 6)
      return res.status(400).json({ error: "Password must be at least 6 characters" });
    user.passwordHash = hashPassword(String(req.body.newPassword));
  }
  await user.save();
  res.json(publicUser(user));
});

// Shipping fee by delivery zone (EGP); free above 5,000 EGP
const SHIPPING = {
  "Cairo": 60,
  "Giza": 60,
  "Qalyubia": 70,
  "Alexandria": 75,
  "Beheira": 85,
  "Dakahlia": 85,
  "Damietta": 85,
  "Gharbia": 85,
  "Kafr El Sheikh": 85,
  "Monufia": 85,
  "Sharqia": 85,
  "Ismailia": 90,
  "Port Said": 90,
  "Suez": 90,
  "Faiyum": 90,
  "Beni Suef": 95,
  "Minya": 100,
  "Asyut": 105,
  "Sohag": 110,
  "Qena": 115,
  "Luxor": 120,
  "Aswan": 125,
  "Red Sea": 130,
  "North Sinai": 130,
  "South Sinai": 130,
  "Matrouh": 130,
  "New Valley": 130,
  "Cairo & Giza": 60,
  Other: 100,
};
const shippingFee = (city, subtotal) =>
  subtotal >= 5000 ? 0 : (SHIPPING[city] ?? SHIPPING.Other);

// ---------- Sizes: per-size stock is the source of truth ----------
const SIZE_LABELS = ["S", "M", "L", "XL", "XXL", "30", "32", "34", "36", "38", "40", "41", "42", "43", "44", "45", "One size"];
const suggestedSizeLabels = (category = "", name = "") => {
  if (["Bags", "Accessories", "Watches", "Ties"].includes(category)) return ["One size"];
  if (category === "Shoes") return ["40", "41", "42", "43", "44", "45"];
  if (category === "Trousers") return ["30", "32", "34", "36", "38"];
  if (["Shirts", "T-Shirts", "Hoodies", "Jackets", "Suits"].includes(category))
    return ["S", "M", "L", "XL", "XXL"];
  // Section categories (Formal / Semi Formal / Casual / Sports) hold mixed
  // product types, so the size family comes from the product name.
  const s = (category + " " + name).toLowerCase();
  if (/watch|bag|\btie\b|\bbelt\b|sunglasses|\bcap\b|accessories/.test(s)) return ["One size"];
  if (/shoe|running|loafer|oxford|derby|sneaker/.test(s)) return ["40", "41", "42", "43", "44", "45"];
  if (/trouser|jeans|pants|shorts/.test(s)) return ["30", "32", "34", "36", "38"];
  return ["S", "M", "L", "XL", "XXL"];
};
// Distribute a legacy total across suggested sizes, preserving the total.
// Admin reviews/adjusts the split in the dashboard before publishing.
const distributeStock = (labels, total) => {
  const n = Math.max(0, Math.floor(Number(total) || 0));
  const base = Math.floor(n / labels.length);
  let rest = n - base * labels.length;
  return labels.map((label) => ({ label, stock: base + (rest-- > 0 ? 1 : 0) }));
};
const normalizeSizes = (input, fallbackStock, category, name) => {
  if (!Array.isArray(input) || !input.length)
    return distributeStock(suggestedSizeLabels(category, name), fallbackStock);
  const allowed = suggestedSizeLabels(category, name);
  const seen = new Set();
  const sizes = input.map((entry) => {
    const label = String(entry && entry.label || "").trim();
    const stock = Number(entry && entry.stock);
    if (!allowed.includes(label) || seen.has(label) || !Number.isInteger(stock) || stock < 0 || stock > 100000)
      throw new Error("Invalid sizes for this product category");
    seen.add(label);
    return { label, stock };
  });
  return sizes;
};
const totalStock = (product) =>
  Array.isArray(product.sizes) && product.sizes.length
    ? product.sizes.reduce((sum, x) => sum + (Number(x.stock) || 0), 0)
    : Number(product.stock) || 0;
const publicProduct = (product, admin) => {
  const p = product.toObject ? product.toObject() : { ...product };
  const sizes = Array.isArray(p.sizes) && p.sizes.length
    ? p.sizes
    : distributeStock(suggestedSizeLabels(p.category, p.name), p.stock);
  const total = sizes.reduce((sum, x) => sum + (Number(x.stock) || 0), 0);
  p.sizes = sizes.map((x) => admin
    ? { label: x.label, stock: Number(x.stock) || 0, available: Number(x.stock) > 0 }
    : { label: x.label, available: Number(x.stock) > 0 });
  p.inStock = total > 0;
  p.lowStock = total > 0 && total <= 5;
  if (admin) p.stock = total; else delete p.stock;
  delete p.appliedStockOps; // internal idempotency tokens, never exposed
  return p;
};
async function ensureProductSizes(productId, session) {
  const product = await Product.findById(productId).session(session || null).lean();
  if (!product) return null;
  if (!Array.isArray(product.sizes) || !product.sizes.length) {
    const sizes = distributeStock(suggestedSizeLabels(product.category, product.name), product.stock);
    await Product.updateOne(
      { _id: productId, $or: [{ sizes: { $exists: false } }, { sizes: { $size: 0 } }] },
      { $set: { sizes, stock: totalStock({ sizes }) } },
      { session },
    );
  }
  return product;
}
// Has this journal op already landed? Proof is the StockOpLedger row
// (new ops) or the legacy appliedStockOps token on the product (ops
// journalled before the ledger existed). Checked inside the caller's
// transaction when a session is given, so the answer and the writes
// that follow it commit or abort together.
async function stockOpAppliedState(productId, token, session) {
  if (!token) return { ledger: false, legacy: false };
  const [ledgerRow, product] = await Promise.all([
    StockOpLedger.findOne({ token }, "_id").session(session || null).lean(),
    productId
      ? Product.findById(productId, "appliedStockOps").session(session || null).lean()
      : null,
  ]);
  return {
    ledger: !!ledgerRow,
    legacy: !!product && (product.appliedStockOps || []).includes(token),
  };
}
async function stockOpAlreadyApplied(productId, token, session) {
  const state = await stockOpAppliedState(productId, token, session);
  return state.ledger || state.legacy;
}
// Per-size deduction inside the caller's transaction: succeeds only if
// that size has enough stock. The ledger row and journal mark-done are
// written by the caller in the same transaction (see mongoStockAdapter).
async function deductSize(productId, size, quantity, session) {
  await ensureProductSizes(productId, session);
  return Product.findOneAndUpdate(
    { _id: productId, sizes: { $elemMatch: { label: size, stock: { $gte: quantity } } } },
    { $inc: { "sizes.$.stock": -quantity, stock: -quantity } },
    { returnDocument: "after", session },
  );
}
async function restoreSize(productId, size, quantity, session) {
  if (!productId || !quantity) return;
  const label = SIZE_LABELS.includes(String(size)) ? String(size) : "One size";
  const r = await Product.updateOne(
    { _id: productId, "sizes.label": label },
    { $inc: { "sizes.$.stock": quantity, stock: quantity } },
    { session },
  );
  if (r.matchedCount) return;
  // Size row missing: create it with the restored quantity.
  const pushed = await Product.updateOne(
    { _id: productId, "sizes.label": { $ne: label } },
    { $push: { sizes: { label, stock: quantity } }, $inc: { stock: quantity } },
    { session },
  );
  if (!pushed.matchedCount)
    throw new Error("Product not found for stock restore");
}
const restoreItems = async (items) => {
  for (const i of items || []) await restoreSize(i.product, i.size, i.quantity);
};
const PAYMENT_METHODS = ["Cash on delivery", "InstaPay", "Vodafone Cash"];

// ---------- Stock journal: idempotent, retry-safe stock movements ----------
// Checkout/edit/cancel first persist the intended stock movements as ops
// on the order document, then apply them one by one. Each op is claimed
// with a conditional atomic update (pending -> applying, claimedAt =
// claim ownership) before stock moves.
//
// FENCING: applying an op is ONE MongoDB transaction that (1) re-reads
// the order and verifies this worker still owns the claim (same
// claimedAt, state "applying"), (2) moves the product stock, (3)
// inserts the op token into StockOpLedger (unique index), and (4)
// marks the journal op done on the order — all committed or all
// aborted together. A worker paused between claim check and product
// update therefore cannot land stock after losing its claim: reclaim,
// compensation sealing, or settlement all write the order document, so
// the paused worker's transaction hits a write conflict on that same
// document and aborts (or, if it starts after settlement, its claim
// check simply finds no matching claim). Token absence after a
// compensation seal is definitive for the same reason: sealing is also
// a transaction that re-reads the ledger and writes the order, so a
// movement either committed before the seal (token present, included
// in compensation) or can never commit after it.
//  - a failure mid-way leaves pending ops that a retry resumes,
//  - two concurrent retries cannot apply the same op twice (claim +
//    unique ledger token),
//  - a crash anywhere replays as a no-op (ledger/legacy token check
//    inside the transaction), never as a second movement,
//  - the order document itself is only finalised after its ops are
//    done, and finalising is conditional on the claim and on no op
//    still being pending/applying.
// An op stuck in "applying" (worker died after claiming) becomes
// reclaimable after STOCK_OP_STALE_MS; fencing makes that safe.
// Transactions need a replica set (Atlas) or mongos. On a standalone
// MongoDB the journal fails safe with TRANSACTIONS_UNAVAILABLE instead
// of falling back to unfenced writes.
const STOCK_OP_STALE_MS = 60 * 1000;
const stockOpKey = (kind, product, size, quantity, index) =>
  [kind, String(product), size, quantity, index].join("|");
const makeStockOps = (kind, lines) =>
  lines.filter((l) => l.quantity > 0).map((l, i) => ({
    key: stockOpKey(kind, l.product, l.size || "One size", l.quantity, i),
    opId: crypto.randomUUID(),
    kind,
    product: l.product,
    size: l.size || "One size",
    quantity: l.quantity,
    state: "pending",
    claimedAt: null,
  }));
// Token recorded on the product when an op lands. Ops journalled before
// opId existed fall back to order+key, which still identifies that one
// in-flight journal uniquely.
const stockOpToken = (orderId, op) => op.opId || String(orderId) + "|legacy|" + op.key;
const insufficientStock = () => {
  const err = new Error("Not enough stock for a product");
  err.code = "INSUFFICIENT_STOCK";
  return err;
};
const stockOpsIncomplete = () => {
  const err = new Error("Stock update still in progress; retry");
  err.code = "STOCK_OPS_INCOMPLETE";
  return err;
};
// No checkout/edit/cancel claim may start while another is in flight on
// the same order; every claim filter carries this condition atomically.
const noStockClaimInFlight = {
  editState: { $in: ["", null] },
  checkoutState: { $in: ["", null] },
};
// No journal settlement (finalise/cancel-complete/delete) while any op
// is still pending or applying.
const noStockOpsInFlight = {
  stockOps: { $not: { $elemMatch: { state: { $in: ["pending", "applying"] } } } },
};
const transactionsUnavailable = () => {
  const err = new Error(
    "Stock journal requires MongoDB transactions (replica set); refusing unfenced stock writes");
  err.code = "TRANSACTIONS_UNAVAILABLE";
  return err;
};
let transactionsSupported = null;
async function assertTransactionsSupported() {
  if (transactionsSupported !== null) {
    if (!transactionsSupported) throw transactionsUnavailable();
    return;
  }
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  transactionsSupported = !!(hello.setName || hello.msg === "isdbgrid");
  if (!transactionsSupported) throw transactionsUnavailable();
}
// Run fn(session) in a snapshot transaction. Write conflicts that
// survive the driver's own retries mean another worker settled first:
// surface them as STOCK_OPS_INCOMPLETE so callers retry/resume against
// the settled state instead of guessing.
async function withStockTransaction(fn) {
  await assertTransactionsSupported();
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => fn(session), {
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" },
    });
  } catch (err) {
    if (err && (err.code === 112 ||
        (err.errorLabels || []).includes("TransientTransactionError") ||
        (err.errorLabels || []).includes("UnknownTransactionCommitResult")))
      throw stockOpsIncomplete();
    throw err;
  } finally {
    await session.endSession().catch(() => {});
  }
}
// Test-only pause points for the MongoDB integration test (paused
// worker between claim check and product update). Never set in
// production; hooks are awaited and their errors abort the operation.
let stockOpTestHooks = null;
const runStockOpTestHook = async (phase, info) => {
  const hook = stockOpTestHooks && stockOpTestHooks[phase];
  if (hook) await hook(info);
};
// Generic runner; persistence is injected so tests can drive it with an
// in-memory store and failure injection. Adapter contract:
//  claim(op) -> true if this caller won the pending->applying transition
//  markDone(op), markPending(op), readOps() -> current ops, applyOp(op)
async function runStockOps(ops, adapter) {
  for (const op of ops) {
    if (op.state === "done" || op.state === "skipped") continue;
    if (!(await adapter.claim(op))) continue; // another worker owns it
    try {
      await adapter.applyOp(op);
    } catch (err) {
      await adapter.markPending(op).catch(() => {});
      throw err;
    }
    await adapter.markDone(op);
    op.state = "done";
  }
  const current = await adapter.readOps();
  const unfinished = current.filter((o) => o.state === "pending" || o.state === "applying");
  if (unfinished.length) throw stockOpsIncomplete();
  return current;
}
// Mongo adapter bound to one order document. Claim ownership is the
// claimedAt timestamp this caller wrote. applyOp is the fenced
// transaction described above: claim check, stock movement, ledger
// insert and journal mark-done commit or abort as one unit, so a
// worker whose claim was reclaimed (or whose journal was sealed for
// compensation, or settled and cleared) cannot move stock afterwards,
// even if it was paused between the claim check and the product
// update. markDone after a committed applyOp is a no-op (the op is
// already done); markPending only releases a claim still owned here.
const mongoStockAdapter = (orderId) => {
  const claims = new Map();
  const ownClaim = (op) => {
    const claimedAt = claims.get(op.key);
    return claimedAt
      ? { key: op.key, state: "applying", claimedAt }
      : { key: op.key, state: "applying" };
  };
  return {
    async claim(op) {
      const staleBefore = new Date(Date.now() - STOCK_OP_STALE_MS);
      const claimedAt = new Date();
      const claimed = await Order.findOneAndUpdate(
        { _id: orderId, stockOps: { $elemMatch: { key: op.key, $or: [
          { state: "pending" },
          { state: "applying", claimedAt: { $lt: staleBefore } },
        ] } } },
        { $set: { "stockOps.$.state": "applying", "stockOps.$.claimedAt": claimedAt } },
        { returnDocument: "after" },
      );
      if (claimed) claims.set(op.key, claimedAt);
      return !!claimed;
    },
    async markDone(op) {
      await Order.updateOne(
        { _id: orderId, stockOps: { $elemMatch: ownClaim(op) } },
        { $set: { "stockOps.$.state": "done", "stockOps.$.claimedAt": null } },
      );
    },
    async markPending(op) {
      await Order.updateOne(
        { _id: orderId, stockOps: { $elemMatch: ownClaim(op) } },
        { $set: { "stockOps.$.state": "pending", "stockOps.$.claimedAt": null } },
      );
    },
    async readOps() {
      const order = await Order.findById(orderId, "stockOps").lean();
      return order ? order.stockOps || [] : [];
    },
    async applyOp(op) {
      const token = stockOpToken(orderId, op);
      await runStockOpTestHook("beforeTransaction", { orderId, op, token });
      await withStockTransaction(async (session) => {
        // (1) Fencing: this worker must still own the claim, read in
        // the same snapshot that will write the order below. Any
        // reclaim/seal/settlement that commits after this snapshot
        // makes our order write conflict and aborts the transaction.
        const stillMine = await Order.findOne(
          { _id: orderId, stockOps: { $elemMatch: ownClaim(op) } }, "_id",
        ).session(session).lean();
        if (!stillMine) throw stockOpsIncomplete();
        await runStockOpTestHook("afterClaimCheck", { orderId, op, token });
        const applied = await stockOpAppliedState(op.product, token, session);
        if (!applied.ledger && !applied.legacy) {
          // (2) Move stock. No match on deduct = insufficient stock
          // (an already-landed op was excluded by the check above).
          if (op.kind === "deduct") {
            const product = await deductSize(op.product, op.size, op.quantity, session);
            if (!product) throw insufficientStock();
          } else {
            await restoreSize(op.product, op.size, op.quantity, session);
          }
        }
        if (!applied.ledger) {
          // (3) Ledger token (also migrates a legacy-token op into the
          // ledger). Unique index: a concurrent landing aborts us.
          await StockOpLedger.create([{
            token, order: orderId, product: op.product,
            kind: op.kind, size: op.size, quantity: op.quantity,
          }], { session });
        }
        // (4) Mark the journal op done, still conditional on owning
        // the claim, in the same transaction.
        const marked = await Order.updateOne(
          { _id: orderId, stockOps: { $elemMatch: ownClaim(op) } },
          { $set: { "stockOps.$.state": "done", "stockOps.$.claimedAt": null } },
          { session },
        );
        if (!marked.matchedCount) throw stockOpsIncomplete();
        await runStockOpTestHook("afterWrites", { orderId, op, token });
      });
    },
  };
};
// Build the compensation journal for a failed checkout/edit: reverse
// every op that actually landed. "Landed" is proven by the ledger /
// legacy token, not just the journal state. Refuses while another
// worker holds a fresh claim; a stale claim may be sealed over because
// fencing (see applyOp) guarantees that worker can no longer land.
// Pure compensation planner: reverse each landed op once, tagging the
// compensation with the source op token so a later sweep can tell which
// landed ops are already compensated and append only the missing ones.
function planCompensationOps(orderId, landed, existingOps) {
  const done = new Set((existingOps || []).map((o) => o.compensates).filter(Boolean));
  return landed
    .filter((o) => !done.has(stockOpToken(orderId, o)))
    .map((o, i) => ({
      key: stockOpKey(o.kind === "deduct" ? "restore" : "deduct", o.product, o.size, o.quantity, "comp" + i + "-" + crypto.randomUUID().slice(0, 8)),
      opId: crypto.randomUUID(),
      compensates: stockOpToken(orderId, o),
      kind: o.kind === "deduct" ? "restore" : "deduct",
      product: o.product, size: o.size, quantity: o.quantity,
      state: "pending", claimedAt: null,
    }));
}
async function buildCompensationOps(order, session) {
  const ops = order.stockOps || [];
  const now = Date.now();
  if (ops.some((o) => o.state === "applying" && o.claimedAt &&
      now - new Date(o.claimedAt).getTime() < STOCK_OP_STALE_MS))
    throw stockOpsIncomplete();
  const landed = [];
  for (const op of ops) {
    if (op.state === "skipped") continue;
    if (op.state === "done" ||
        await stockOpAlreadyApplied(op.product, stockOpToken(order._id, op), session))
      landed.push(op);
  }
  const kept = ops.map((o) =>
    o.state === "pending" || o.state === "applying"
      ? { ...o, state: "skipped", claimedAt: null } : o);
  return [...kept, ...planCompensationOps(order._id, landed, ops)];
}
// Seal a journal into compensation in ONE transaction: re-read the
// order under the caller's state filter, prove which ops landed from
// the ledger, and write the sealed journal + new state atomically.
// A paused worker either committed before this snapshot (its token is
// present and compensated) or its transaction write-conflicts on the
// order document and aborts — token absence at seal time is therefore
// definitive, and the journal can never be deleted under a worker
// that could still land. Returns the sealed order, or null if the
// state filter no longer matches (another worker settled first).
async function sealCompensationJournal(orderId, filter, set) {
  return withStockTransaction(async (session) => {
    const current = await Order.findOne({ _id: orderId, ...filter })
      .session(session).lean();
    if (!current) return null;
    const stockOps = await buildCompensationOps(current, session);
    const sealed = await Order.findOneAndUpdate(
      { _id: orderId, ...filter },
      { $set: { ...set, stockOps } },
      { returnDocument: "after", session },
    ).lean();
    if (!sealed) throw stockOpsIncomplete();
    return sealed;
  });
}
const applyOrderStockOps = async (orderId) => {
  const order = await Order.findById(orderId, "stockOps").lean();
  if (!order) throw new Error("Order not found");
  return runStockOps(order.stockOps || [], mongoStockAdapter(orderId));
};
// Apply a compensating journal, then re-check the ledger tokens as a
// belt-and-braces sweep: with transactional sealing no op can land
// after the seal, but any landed op somehow missing compensation gets
// it appended (conditionally, once per token) and applied too.
async function runCompensationJournal(orderId) {
  for (let round = 0; round < 5; round++) {
    await applyOrderStockOps(orderId);
    const order = await Order.findById(orderId, "stockOps").lean();
    if (!order) return;
    const originals = (order.stockOps || []).filter((o) => !o.compensates);
    const landed = [];
    for (const op of originals) {
      if (op.state === "done" ||
          await stockOpAlreadyApplied(op.product, stockOpToken(orderId, op)))
        landed.push(op);
    }
    const missing = planCompensationOps(orderId, landed, order.stockOps || []);
    if (!missing.length) return;
    for (const op of missing) {
      await Order.updateOne(
        { _id: orderId, "stockOps.compensates": { $ne: op.compensates } },
        { $push: { stockOps: op } },
      );
    }
  }
  throw stockOpsIncomplete();
}
// Cancel claim + journalled restore. Safe to call again after a failure:
// an already-cancelled order with stockRestorePending resumes its ops.
async function cancelOrderWithStock(order, fromStatuses, extraSet = {}) {
  if (order.status === "cancelled" && order.stockRestored) return order;
  let claimed = null;
  if (order.status !== "cancelled") {
    // The claim itself refuses an order with an edit/checkout journal in
    // flight, atomically: cancel can never replace an edit's stockOps,
    // and an edit claim (status must stay "pending") can never start
    // once cancel has won.
    claimed = await Order.findOneAndUpdate(
      // updatedAt pins the items this restore journal was built from: if
      // an edit finalised after the caller read the order, the claim
      // fails instead of restoring the old quantities.
      { _id: order._id, status: { $in: fromStatuses },
        ...(order.updatedAt ? { updatedAt: order.updatedAt } : {}),
        ...noStockClaimInFlight },
      { $set: { status: "cancelled", stockRestorePending: true, stockRestored: false,
        stockOps: makeStockOps("restore", order.items), ...extraSet } },
      { returnDocument: "after" },
    );
    if (!claimed) {
      // Lost the race: re-read and fall through to resume whoever claimed.
      claimed = await Order.findById(order._id);
      if (!claimed || claimed.status !== "cancelled" ||
          claimed.editState || claimed.checkoutState) return null;
    }
  } else {
    claimed = order;
    if (claimed.editState || claimed.checkoutState) return null;
    if (!claimed.stockRestorePending && !claimed.stockRestored) {
      // Legacy cancelled order with no journal: start one now.
      claimed = await Order.findOneAndUpdate(
        { _id: order._id, status: "cancelled", stockRestored: { $ne: true },
          stockRestorePending: { $ne: true }, ...noStockClaimInFlight },
        { $set: { stockRestorePending: true, stockOps: makeStockOps("restore", order.items) } },
        { returnDocument: "after" },
      ) || await Order.findById(order._id);
      if (!claimed || claimed.editState || claimed.checkoutState) return null;
    }
  }
  await applyOrderStockOps(claimed._id);
  const done = await Order.findOneAndUpdate(
    { _id: claimed._id, status: "cancelled", stockRestorePending: true,
      ...noStockOpsInFlight },
    { $set: { stockRestored: true, stockRestorePending: false, stockOps: [] } },
    { returnDocument: "after" },
  );
  return done || Order.findById(claimed._id);
}
// Finish a journalled checkout: apply deduct ops, then clear the claim.
// Returns the finalised order. Throws INSUFFICIENT_STOCK (caller then
// compensates) or STOCK_OPS_INCOMPLETE (retry/recovery resumes).
async function finaliseCheckoutOrder(orderId) {
  await applyOrderStockOps(orderId);
  const done = await Order.findOneAndUpdate(
    { _id: orderId, checkoutState: "applying", ...noStockOpsInFlight },
    { $set: { checkoutState: "", stockOps: [] } },
    { returnDocument: "after" },
  );
  if (done) return done;
  const current = await Order.findById(orderId);
  if (current && !current.checkoutState) return current;
  throw stockOpsIncomplete();
}
// Durable checkout rollback: seal the journal into "compensating" with
// restore ops for everything that landed, apply them, then remove the
// order. Every step is resumable, so a failed restore is retried by
// the recovery sweep instead of only being logged.
async function compensateCheckoutOrder(orderId) {
  let current = await Order.findById(orderId).lean();
  if (!current) return true;
  if (current.checkoutState === "applying") {
    current = await sealCompensationJournal(
      orderId, { checkoutState: "applying" }, { checkoutState: "compensating" },
    ) || await Order.findById(orderId).lean();
  }
  if (!current) return true;
  if (current.checkoutState !== "compensating") return false;
  await runCompensationJournal(orderId);
  // Delete only once no op is pending/applying: with fencing a paused
  // worker cannot land after this, and the guard proves the journal
  // being removed is fully settled.
  const deleted = await Order.deleteOne(
    { _id: orderId, checkoutState: "compensating", ...noStockOpsInFlight });
  if (!deleted.deletedCount && await Order.exists({ _id: orderId }))
    throw stockOpsIncomplete();
  return true;
}
// Resume checkouts interrupted by a crash/restart: finish applying, or
// compensate when stock ran out. Runs at startup and on an interval;
// claim + token idempotency make it safe beside live requests.
async function recoverCheckoutOrders() {
  const stuck = await Order.find(
    { checkoutState: { $in: ["applying", "compensating"] },
      updatedAt: { $lt: new Date(Date.now() - STOCK_OP_STALE_MS) } },
    "_id checkoutState",
  ).lean();
  for (const order of stuck) {
    try {
      if (order.checkoutState === "compensating") {
        await compensateCheckoutOrder(order._id);
      } else {
        try {
          await finaliseCheckoutOrder(order._id);
        } catch (err) {
          if (err.code !== "INSUFFICIENT_STOCK") throw err;
          await compensateCheckoutOrder(order._id);
        }
      }
    } catch (err) {
      console.error("Checkout recovery pending", String(order._id), err.message);
    }
  }
  return stuck.length;
}

// ---------- Pure helpers (unit-tested) ----------
const parsePagination = (query, { defaultLimit = 20, maxLimit = 100, maxPage = 10000 } = {}) => {
  const rawPage = Math.floor(Number(query.page));
  const rawLimit = Math.floor(Number(query.limit));
  const page = Number.isFinite(rawPage) ? Math.min(Math.max(rawPage, 1), maxPage) : 1;
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(rawLimit, maxLimit) : defaultLimit;
  return { page, limit, skip: (page - 1) * limit };
};
// CSV cell: quote properly and neutralise spreadsheet formula injection.
const csvCell = (value) => {
  let text = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
};
const buildOrdersCsv = (orders) => {
  const header = ["Order", "Date", "Customer", "Email", "Phone", "Address", "City",
    "Payment", "Payment status", "Status", "Item", "Size", "Qty", "Price", "Line total",
    "Subtotal", "Shipping", "Total"];
  const rows = [header.map(csvCell).join(",")];
  for (const o of orders)
    for (const i of o.items || [])
      rows.push([
        String(o._id).slice(-6).toUpperCase(),
        o.createdAt ? new Date(o.createdAt).toISOString() : "",
        o.customer?.name || "", o.customer?.email || "", o.customer?.phone || "",
        o.customer?.address || "", o.customer?.city || "",
        o.paymentMethod || "Cash on delivery", o.paymentStatus || "unpaid", o.status || "",
        i.name || "", i.size || "One size", i.quantity, i.price,
        (Number(i.price) || 0) * (Number(i.quantity) || 0),
        o.subtotal, o.shippingFee, o.total,
      ].map(csvCell).join(","));
  return rows.join("\r\n") + "\r\n";
};
const validatePaymentMethod = (value) => {
  const method = String(value || "Cash on delivery");
  if (!PAYMENT_METHODS.includes(method)) throw new Error("Choose a payment method");
  return method;
};
// Manual-payment receipt: a base64 image data URL, capped at 2.8 MB of
// decoded bytes (same cap as product images, so the JSON body stays
// under Vercel's limit). Type is checked by magic bytes, not just the
// declared MIME, so a renamed non-image cannot pass.
const PAYMENT_PROOF_MAX_BYTES = Math.floor(2.8 * 1024 * 1024);
const validatePaymentProof = (value) => {
  const raw = String(value || "");
  const match = raw.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) throw new Error("Upload a PNG, JPG or WebP screenshot of the receipt");
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length || bytes.length > PAYMENT_PROOF_MAX_BYTES)
    throw new Error("Receipt image is too large. Please choose an image under 2.8 MB.");
  const isPng = bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isJpeg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isWebp = bytes.length > 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  const ok = (match[1] === "png" && isPng) || (match[1] === "jpeg" && isJpeg) || (match[1] === "webp" && isWebp);
  if (!ok) throw new Error("Upload a PNG, JPG or WebP screenshot of the receipt");
  return raw;
};
// Order shape safe to send to its owner or admin lists: never the
// receipt image itself (select:false already excludes it; this also
// covers documents loaded with the proof selected).
const publicOrder = (order) => {
  const o = order && order.toObject ? order.toObject() : { ...(order || {}) };
  o.hasPaymentProof = Boolean(o.paymentProofUploadedAt);
  delete o.paymentProof;
  if (!o.paymentStatus) o.paymentStatus = "unpaid";
  return o;
};
// Merge duplicate checkout lines; validate quantity + size label shape.
// Category-level size validation happens against the product document.
const parseCheckoutItems = (items) => {
  if (!Array.isArray(items) || !items.length) throw new Error("Cart is empty");
  const wanted = new Map();
  for (const item of items) {
    const qty = item && item.quantity;
    if (!item || !item.productId || !Number.isInteger(qty) || qty < 1 || qty > 99)
      throw new Error("Invalid quantity");
    if (!SIZE_LABELS.includes(String(item.size || "")))
      throw new Error("Choose a size for every item");
    const key = String(item.productId) + "|" + String(item.size);
    const prev = wanted.get(key);
    wanted.set(key, { productId: String(item.productId), size: String(item.size),
      quantity: (prev ? prev.quantity : 0) + qty });
  }
  for (const line of wanted.values())
    if (line.quantity > 99) throw new Error("Invalid quantity");
  return [...wanted.values()];
};
// Plan a customer order edit: new lines + the stock deltas they imply.
const planOrderEdit = (orderItems, wanted) => {
  const lines = (orderItems || []).map((i) => {
    const key = String(i.product) + "|" + String(i.size || "One size");
    return { item: i, quantity: wanted.has(key) ? wanted.get(key) : i.quantity };
  });
  const newItems = lines.filter((l) => l.quantity > 0).map(({ item, quantity }) => ({
    product: item.product, name: item.name, image: item.image,
    price: item.price, quantity, size: item.size || "One size",
  }));
  const deducts = [], restores = [];
  for (const { item, quantity } of lines) {
    const delta = quantity - item.quantity;
    const line = { product: item.product, size: item.size || "One size", quantity: Math.abs(delta) };
    if (delta > 0) deducts.push(line);
    else if (delta < 0) restores.push(line);
  }
  return { lines, newItems, deducts, restores };
};

// ---------- Products API (Add / Update / Delete) ----------
app.get("/api/products", async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search : ""; const category = typeof req.query.category === "string" ? req.query.category : "All"; const sort = typeof req.query.sort === "string" ? req.query.sort : "newest";
  const filter = {};
  if (category !== "All") filter.category = category;
  if (search) {
    const safe = String(search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = ["name", "description", "category"].map((f) => ({
      [f]: { $regex: safe, $options: "i" },
    }));
  }
  const sorts = {
    newest: { createdAt: -1 },
    "price-low": { price: 1 },
    "price-high": { price: -1 },
    rating: { rating: -1 },
    stock: { stock: -1 },
  };
  const { limit, skip } = parsePagination(
    { page: Math.floor((Number(req.query.skip) || 0) / (Number(req.query.limit) || 500)) + 1, limit: req.query.limit },
    { defaultLimit: 500, maxLimit: 500, maxPage: 200 },
  );
  const products = await Product.find(filter)
    .sort(sorts[sort] || sorts.newest)
    .skip(skip)
    .limit(limit)
    .lean();
  res.json(products.map((p) => publicProduct(p, isAdmin(req))));
});

app.get("/api/products/:id", async (req, res) => {
  try { const p = await Product.findById(req.params.id).lean(); if (!p) return res.status(404).json({error:"Product not found"}); res.json(publicProduct(p, isAdmin(req))); }
  catch { res.status(404).json({error:"Product not found"}); }
});
// Only these fields may be written from the dashboard (no rating/reviewsCount)
const CATEGORIES = ["Formal", "Semi Formal", "Casual", "Sports", "Bags", "Accessories", "Shirts", "T-Shirts", "Hoodies", "Jackets", "Trousers", "Shoes", "Suits", "Ties", "Watches"];
const productFields = (body, existing) => {
  const out = {};
  if (body.name !== undefined) out.name = cleanText(body.name, 160);
  if (body.description !== undefined) out.description = cleanText(body.description, 1200);
  if (body.category !== undefined) {
    if (!CATEGORIES.includes(String(body.category))) throw new Error("Invalid category");
    out.category = String(body.category);
  }
  if (body.image !== undefined) {
    const image = String(body.image).trim();
    if (image && !(/^(?:data:image\/(?:png|jpeg|webp|gif);base64,|https:\/\/|images\/)/i.test(image)))
      throw new Error("Invalid image");
    out.image = image;
  }
  if (body.price !== undefined) {
    out.price = Number(body.price);
    if (!Number.isFinite(out.price) || out.price < 0) throw new Error("Invalid price");
  }
  const category = out.category || (existing && existing.category) || "";
  const name = out.name || (existing && existing.name) || "";
  if (body.sizes !== undefined) {
    // Size data was actually edited: total is derived server-side.
    out.sizes = normalizeSizes(body.sizes, body.stock, category, name);
    out.stock = totalStock(out);
  } else if (body.stock !== undefined && !(existing && Array.isArray(existing.sizes) && existing.sizes.length)) {
    // Create (or legacy product without sizes): distribute the total.
    // On update of a product that already has per-size stock, a bare
    // legacy `stock` total is ignored so it cannot clobber the split.
    out.sizes = normalizeSizes(null, body.stock, category, name);
    out.stock = totalStock(out);
  } else if (existing && out.category && out.category !== existing.category &&
             Array.isArray(existing.sizes) && existing.sizes.length) {
    // Category changed without new size data: existing labels must still
    // belong to the new category's size family.
    const allowed = suggestedSizeLabels(category, name);
    if (existing.sizes.some((x) => !allowed.includes(x.label)))
      throw new Error("Sizes do not match the new category; update sizes too");
  }
  return out;
};

// Create is separate from update: this route has no :id and must never
// look one up. Required fields are validated before Product.create.
const buildNewProduct = (body) => {
  const data = productFields(body || {}, null);
  if (!data.name) throw new Error("Product name is required");
  if (!data.category) throw new Error("Product category is required");
  if (data.price === undefined) throw new Error("Product price is required");
  if (!data.sizes) { data.sizes = normalizeSizes(null, 0, data.category, data.name); data.stock = 0; }
  if (data.description === undefined) data.description = "";
  if (data.image === undefined) data.image = "";
  return data;
};
app.post("/api/products", requireAdmin, async (req, res) => {
  try {
    const data = buildNewProduct(req.body);
    res.status(201).json(publicProduct(await Product.create(data), true));
  } catch (err) {
    res.status(400).json({ error: err.message || "Invalid request" });
  }
});

app.put("/api/products/:id", requireAdmin, async (req, res) => {
  try {
    const existing = await Product.findById(req.params.id).lean();
    if (!existing) return res.status(404).json({ error: "Product not found" });
    const data = productFields(req.body, existing);
    // An empty image field means "keep the current photo"
    if (!data.image) delete data.image;
    const product = await Product.findByIdAndUpdate(req.params.id, data, {
      returnDocument: "after",
      runValidators: true,
    });
    if (!product) return res.status(404).json({ error: "Product not found" });
    res.json(publicProduct(product, true));
  } catch (err) {
    res.status(400).json({ error: err.message || "Invalid request" });
  }
});

app.delete("/api/products/:id", requireAdmin, async (req, res) => {
  await Product.findByIdAndDelete(req.params.id);
  res.json({ message: "Product deleted" });
});

// ---------- Stats API ----------
app.get("/api/admin/me", (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ error: "Not logged in" });
  res.json({ username: ADMIN_USERNAME });
});

app.get("/api/stats", requireAdmin, async (req, res) => {
  const products = await Product.find();
  // In-flight checkouts are not orders yet; recovery resolves them.
  const orders = await Order.find({ checkoutState: { $in: ["", null] } });
  const byCategory = {};
  products.forEach((p) => {
    byCategory[p.category] = (byCategory[p.category] || 0) + p.price * totalStock(p);
  });
  res.json({
    totalProducts: products.length,
    inventoryValue: products.reduce((s, p) => s + p.price * totalStock(p), 0),
    lowStock: products.filter((p) => totalStock(p) <= 5).length,
    totalOrders: orders.length,
    revenue: orders.reduce((s, o) => s + o.total, 0),
    byCategory,
  });
});

// ---------- Orders API (Checkout) ----------
app.post("/api/orders", async (req, res) => {
  const userId = currentUserId(req);
  if (!userId)
    return res.status(401).json({
      error: "Please log in to place your order",
      code: "LOGIN_REQUIRED",
    });
  const user = await User.findById(userId);
  if (!user)
    return res.status(401).json({
      error: "Please log in to place your order",
      code: "LOGIN_REQUIRED",
    });
  const { items } = req.body;
  const delivery = req.body.delivery || {};
  const customer = {
    name: String(delivery.name || (user && user.name) || "").trim(),
    email: user ? user.email : cleanText(delivery.email, 160),
    phone: cleanText(delivery.phone, 300),
    phone2: cleanText(delivery.phone2, 300),
    address: cleanText(delivery.address, 300),
    city: cleanText(delivery.city, 300),
    notes: cleanText(delivery.notes, 300),
  };
  if (!customer.name || !customer.phone || !customer.address || !customer.city)
    return res
      .status(400)
      .json({ error: "Enter your name, phone, address and city" });
  let paymentMethod, wanted;
  try {
    paymentMethod = validatePaymentMethod(req.body.paymentMethod);
    wanted = parseCheckoutItems(items);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  // Client idempotency key: a retried checkout resumes the same
  // journalled order instead of deducting and ordering twice.
  const rawKey = String(req.body.checkoutKey || "");
  const clientCheckoutKey = /^[A-Za-z0-9-]{8,80}$/.test(rawKey) ? rawKey : "";
  const resumeExisting = async () => {
    if (!clientCheckoutKey) return null;
    // Concurrent retries with the same key: the winner may still be
    // applying its journal, so wait briefly and re-read instead of
    // failing the duplicates with 503 — they must return the same order.
    for (let attempt = 0; attempt < 40; attempt++) {
      const existing = await Order.findOne({ clientCheckoutKey }).lean();
      if (!existing) return null;
      // A checkout key can only be resumed by the account that owns it.
      // In particular, a pre-login guest journal is never handed to (or
      // silently linked to) whichever account happens to retry its key.
      if (!existing.user || String(existing.user) !== String(user._id))
        throw new Error("This checkout was already used");
      if (!existing.checkoutState) return existing;
      if (existing.checkoutState === "compensating") {
        await compensateCheckoutOrder(existing._id);
        return null; // rolled back and removed; place a fresh order below
      }
      try {
        return await finaliseCheckoutOrder(existing._id);
      } catch (err) {
        if (err.code === "INSUFFICIENT_STOCK") {
          await compensateCheckoutOrder(existing._id);
          throw err;
        }
        if (err.code !== "STOCK_OPS_INCOMPLETE") throw err;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    const settled = await Order.findOne({ clientCheckoutKey }).lean();
    if (settled && !settled.checkoutState) return settled;
    throw stockOpsIncomplete();
  };
  let order = null;
  try {
    const resumed = await resumeExisting();
    if (resumed) return res.status(201).json(resumed);
    let total = 0;
    const orderItems = [];
    for (const { productId, size, quantity } of wanted) {
      // Size must belong to this product's category family and exist on it
      const existing = await Product.findById(productId).lean().catch(() => null);
      if (!existing) throw new Error("Product not found");
      if (!suggestedSizeLabels(existing.category, existing.name).includes(size))
        throw new Error("That size is not available for this product");
      total += existing.price * quantity;
      orderItems.push({
        product: existing._id,
        name: existing.name,
        image: existing.image,
        price: existing.price,
        quantity,
        size,
      });
    }
    const fee = shippingFee(customer.city, total);
    // Persist the order WITH its deduct journal before any stock moves:
    // from here every failure is resumable, never a stranded deduction.
    try {
      order = await Order.create({
        user: user._id,
        paymentMethod,
        customer,
        items: orderItems,
        subtotal: total,
        shippingFee: fee,
        total: total + fee,
        checkoutState: "applying",
        clientCheckoutKey,
        stockOps: makeStockOps("deduct", orderItems),
      });
    } catch (err) {
      // Same checkout key raced us: resume the winner's order.
      if (err.code === 11000 && clientCheckoutKey) {
        const winner = await resumeExisting();
        if (winner) return res.status(201).json(winner);
      }
      throw err;
    }
    // A concurrent duplicate (same checkoutKey) may own the op claim
    // right now; wait briefly for it to settle instead of failing the
    // creator with 503 while the duplicates succeed.
    for (let attempt = 0; ; attempt++) {
      try {
        return res.status(201).json(await finaliseCheckoutOrder(order._id));
      } catch (err) {
        if (err.code !== "STOCK_OPS_INCOMPLETE" || attempt >= 40) throw err;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
  } catch (err) {
    if (err.code === "INSUFFICIENT_STOCK" && order) {
      // Durable rollback through the journal; if returning stock fails,
      // the order stays "compensating" for the recovery sweep.
      try {
        await compensateCheckoutOrder(order._id);
      } catch (rollbackErr) {
        console.error("Checkout compensation pending", String(order._id), rollbackErr.message);
        return res.status(503).json({ error: "Not enough stock for a product; stock restore is pending and will be retried" });
      }
      return res.status(400).json({ error: "Not enough stock for a product" });
    }
    if (err.code === "STOCK_OPS_INCOMPLETE" || (order && err.code !== "INSUFFICIENT_STOCK")) {
      // Journal is persisted; recovery (or a retry with the same
      // checkout key) finishes or compensates it. Never guess here.
      console.error("Checkout journal pending", order ? String(order._id) : "-", err.message);
      return res.status(503).json({ error: "Your order is still being placed; please retry checkout" });
    }
    res.status(400).json({ error: err.message || "Invalid request" });
  }
});

app.get("/api/my-orders", async (req, res) => {
  const userId = currentUserId(req);
  if (!userId) return res.status(401).json({ error: "Not logged in" });
  const orders = await Order.find({ user: userId, checkoutState: { $in: ["", null] } })
    .sort({ createdAt: -1 }).limit(20).lean();
  res.json(orders.map(publicOrder));
});

// Customer can cancel within 2 hours of ordering; after that, support.
// Cancellation is journalled: if stock restore fails, the order stays
// cancelled with stockRestorePending and calling cancel again resumes it.
app.post("/api/my-orders/:id/cancel", async (req, res) => {
  const userId = currentUserId(req);
  if (!userId) return res.status(401).json({ error: "Not logged in" });
  const order = await Order.findOne({ _id: req.params.id, user: userId });
  if (!order) return res.status(404).json({ error: "Order not found" });
  const resuming = order.status === "cancelled" && order.stockRestorePending;
  if (!resuming) {
    if (order.status === "cancelled" && order.stockRestored) return res.json(order);
    if (order.status !== "pending")
      return res.status(400).json({ error: "This order can no longer be cancelled online. Please contact support." });
    if (Date.now() - new Date(order.createdAt).getTime() > 2 * 60 * 60 * 1000)
      return res.status(400).json({ error: "Cancellation window (2 hours) has passed. Please contact support." });
    if (order.editState || order.checkoutState)
      return res.status(409).json({ error: "An edit is still being applied; retry the edit first" });
  }
  try {
    const done = await cancelOrderWithStock(order, ["pending"],
      { cancelReason: cleanText(req.body.reason, 300) });
    if (!done)
      return res.status(409).json({ error: "Order changed; refresh and try again" });
    res.json(done);
  } catch (err) {
    console.error("Cancel stock restore pending", String(order._id), err.message);
    res.status(503).json({ error: "Order cancelled; stock restore is pending and will be retried. Please retry or contact support." });
  }
});

// Customer can edit quantities/remove items within 2 hours.
// Size is part of each line's identity and is preserved. The edit is
// journalled on the order before any stock moves: claim (editState +
// pendingItems + stockOps) -> apply ops -> conditional finalise. A
// failure at any step is resumed by retrying the same edit; insufficient
// stock compensates already-applied ops through the same journal.
app.post("/api/my-orders/:id/edit", async (req, res) => {
  const userId = currentUserId(req);
  if (!userId) return res.status(401).json({ error: "Not logged in" });
  let order = await Order.findOne({ _id: req.params.id, user: userId });
  if (!order) return res.status(404).json({ error: "Order not found" });
  const wanted = new Map();
  for (const item of req.body.items || []) {
    const qty = item && item.quantity;
    const size = String(item && item.size || "");
    if (!item || !item.productId || !SIZE_LABELS.includes(size) || !Number.isInteger(qty) || qty < 0 || qty > 99)
      return res.status(400).json({ error: "Invalid quantity or size" });
    wanted.set(String(item.productId) + "|" + size, qty);
  }
  const signature = (items) => (items || [])
    .map((i) => String(i.product) + "|" + (i.size || "One size") + "|" + i.quantity)
    .sort().join(";");
  const resuming = order.editState === "applying" || order.editState === "compensating";
  if (!resuming) {
    if (order.status !== "pending" || Date.now() - new Date(order.createdAt).getTime() > 2 * 60 * 60 * 1000)
      return res.status(400).json({ error: "Editing window (2 hours) has passed. Please contact support." });
    const plan = planOrderEdit(order.items, wanted);
    if (!plan.newItems.length)
      return res.status(400).json({ error: "Order cannot be empty — cancel it instead" });
    const subtotal = plan.newItems.reduce((sum, i) => sum + i.price * i.quantity, 0);
    const fee = shippingFee(order.customer.city, subtotal);
    const editKey = crypto.randomUUID();
    order = await Order.findOneAndUpdate(
      // updatedAt pins the items the edit plan was computed from, and
      // noStockClaimInFlight makes edit-vs-cancel/checkout atomic.
      { _id: order._id, user: userId, status: "pending",
        ...(order.updatedAt ? { updatedAt: order.updatedAt } : {}),
        ...noStockClaimInFlight },
      { $set: { editState: "applying", editKey, pendingItems: plan.newItems,
        pendingTotals: { subtotal, shippingFee: fee, total: subtotal + fee },
        stockOps: [...makeStockOps("deduct", plan.deducts), ...makeStockOps("restore", plan.restores)] } },
      { returnDocument: "after" },
    );
    if (!order)
      return res.status(409).json({ error: "Order changed; refresh and try again" });
  } else {
    // Retry must be the same edit that was claimed.
    const plan = planOrderEdit(order.items, wanted);
    if (signature(plan.newItems) !== signature(order.pendingItems))
      return res.status(409).json({ error: "A previous edit is still being applied; retry that edit first" });
  }
  try {
    if (order.editState === "applying") {
      try {
        await applyOrderStockOps(order._id);
      } catch (err) {
        if (err.code !== "INSUFFICIENT_STOCK") throw err;
        // Compensate: skip unapplied ops, reverse every op that landed
        // (proven by product token, incl. crash-before-markDone ones)
        // through the journal, then clear the edit claim.
        order = await sealCompensationJournal(
          order._id,
          { editKey: order.editKey, editState: "applying", status: "pending" },
          { editState: "compensating" },
        ) || await Order.findById(order._id);
      }
    }
    if (order.editState === "compensating") {
      await runCompensationJournal(order._id);
      await Order.findOneAndUpdate(
        { _id: order._id, editKey: order.editKey, editState: "compensating",
          status: "pending", ...noStockOpsInFlight },
        { $set: { editState: "", editKey: "", pendingItems: [], stockOps: [] } },
      );
      return res.status(400).json({ error: "Not enough stock for a product" });
    }
    const finalised = await Order.findOneAndUpdate(
      { _id: order._id, editKey: order.editKey, editState: "applying",
        status: "pending", ...noStockOpsInFlight },
      { $set: { items: order.pendingItems,
        subtotal: order.pendingTotals.subtotal,
        shippingFee: order.pendingTotals.shippingFee,
        total: order.pendingTotals.total,
        editState: "", editKey: "", pendingItems: [], stockOps: [] } },
      { returnDocument: "after" },
    );
    if (!finalised)
      return res.status(503).json({ error: "Edit is being applied; please retry" });
    res.json(finalised);
  } catch (err) {
    console.error("Edit stock journal pending", String(order._id), err.message);
    res.status(503).json({ error: "Edit could not be completed yet; please retry the same edit" });
  }
});

// ---------- Manual payment confirmation (Vodafone Cash / InstaPay) ----------
// Customer uploads the receipt screenshot for their own order; admin
// then verifies or rejects it. That is how the store knows they paid.
app.post("/api/orders/:id/payment-proof", rateLimit("payment-proof", 20, 15 * 60 * 1000), async (req, res) => {
  const userId = currentUserId(req);
  if (!userId) return res.status(401).json({ error: "Please log in to upload your receipt", code: "LOGIN_REQUIRED" });
  if (!mongoose.isValidObjectId(req.params.id))
    return res.status(404).json({ error: "Order not found" });
  let proof;
  try {
    proof = validatePaymentProof(req.body && req.body.proof);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  const reference = cleanText(req.body && req.body.reference, 80);
  const order = await Order.findOne({ _id: req.params.id, user: userId });
  if (!order) return res.status(404).json({ error: "Order not found" });
  if (!["Vodafone Cash", "InstaPay"].includes(order.paymentMethod))
    return res.status(400).json({ error: "This order is cash on delivery; no receipt is needed" });
  if (order.status === "cancelled")
    return res.status(400).json({ error: "This order is cancelled" });
  if (order.paymentStatus === "verified")
    return res.status(409).json({ error: "Payment is already verified" });
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, user: userId, paymentStatus: { $ne: "verified" } },
    { $set: {
      paymentProof: proof,
      paymentReference: reference,
      paymentStatus: "receipt_uploaded",
      paymentProofUploadedAt: new Date(),
      paymentReviewedAt: null,
    } },
    { returnDocument: "after" },
  );
  if (!updated) return res.status(409).json({ error: "Payment is already verified" });
  res.json({
    paymentStatus: updated.paymentStatus,
    paymentReference: updated.paymentReference,
    paymentProofUploadedAt: updated.paymentProofUploadedAt,
  });
});
// Receipt image itself: only the order owner or admin may see it.
app.get("/api/orders/:id/payment-proof", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id))
    return res.status(404).json({ error: "Order not found" });
  const order = await Order.findById(req.params.id).select("+paymentProof").lean();
  if (!order || !order.paymentProof)
    return res.status(404).json({ error: "No receipt uploaded for this order" });
  const userId = currentUserId(req);
  const isOwner = userId && order.user && String(order.user) === String(userId);
  if (!isAdmin(req) && !isOwner)
    return res.status(403).json({ error: "Forbidden" });
  res.setHeader("Cache-Control", "no-store");
  res.json({
    proof: order.paymentProof,
    paymentStatus: order.paymentStatus || "unpaid",
    paymentReference: order.paymentReference || "",
    paymentProofUploadedAt: order.paymentProofUploadedAt || null,
  });
});
// Admin marks a receipt verified or rejected; customer sees it in Track.
app.patch("/api/orders/:id/payment-status", requireAdmin, async (req, res) => {
  const next = String((req.body && req.body.paymentStatus) || "");
  if (!["verified", "rejected"].includes(next))
    return res.status(400).json({ error: "Choose verified or rejected" });
  if (!mongoose.isValidObjectId(req.params.id))
    return res.status(404).json({ error: "Order not found" });
  const updated = await Order.findOneAndUpdate(
    { _id: req.params.id, paymentStatus: "receipt_uploaded" },
    { $set: { paymentStatus: next, paymentReviewedAt: new Date() } },
    { returnDocument: "after" },
  ).lean();
  if (!updated)
    return res.status(409).json({ error: "No receipt is waiting for review on this order" });
  res.json(publicOrder(updated));
});

// Site rating after checkout; average shown at the top of the store
app.post("/api/site-rating", async (req, res) => {
  const userId = currentUserId(req);
  if (!userId) return res.status(401).json({ error: "Not logged in" });
  const stars = Number(req.body.stars);
  if (!(stars >= 0.5 && stars <= 5 && Number.isInteger(stars * 2)))
    return res.status(400).json({ error: "Choose 0.5 to 5 stars" });
  await SiteRating.findOneAndUpdate({ user: userId }, { stars, comment: String(req.body.comment || "").slice(0, 300) }, { upsert: true });
  res.status(201).json({ message: "Thanks for rating" });
});

app.get("/api/site-rating", async (req, res) => {
  const ratings = await SiteRating.find({}, "stars").lean();
  const count = ratings.length;
  const average = count
    ? Math.round((ratings.reduce((a, r) => a + r.stars, 0) / count) * 10) / 10
    : 0;
  res.json({ average, count });
});

// Admin can delete an order entirely. Stock is restored through the
// journal BEFORE the record is removed, so a restore failure keeps the
// order (cancelled, stockRestorePending) and delete can be retried.
app.delete("/api/orders/:id", requireAdmin, async (req, res) => {
  const order = await Order.findById(req.params.id);
  if (!order) return res.status(404).json({ error: "Order not found" });
  if (order.editState || order.checkoutState)
    return res.status(409).json({ error: "A stock update is still being applied; retry shortly" });
  try {
    if (["pending", "preparing", "shipped"].includes(order.status) ||
        (order.status === "cancelled" && order.stockRestorePending)) {
      const done = await cancelOrderWithStock(order, ["pending", "preparing", "shipped"]);
      if (!done) return res.status(409).json({ error: "Order changed; refresh and try again" });
    }
  } catch (err) {
    console.error("Delete stock restore pending", String(order._id), err.message);
    return res.status(503).json({ error: "Stock restore is pending; retry delete to finish" });
  }
  await Order.findByIdAndDelete(req.params.id);
  res.json({ message: "Order deleted" });
});

const orderFilter = (query) => {
  const status = typeof query.status === "string" ? query.status : "";
  const search = typeof query.search === "string" ? query.search.trim().slice(0, 80) : "";
  // In-flight checkouts are not orders yet; recovery resolves them.
  const filter = { checkoutState: { $in: ["", null] } };
  if (["pending", "preparing", "shipped", "delivered", "cancelled"].includes(status)) filter.status = status;
  if (search) {
    const safe = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = [
      { "customer.phone": { $regex: safe, $options: "i" } },
      { "customer.name": { $regex: safe, $options: "i" } },
    ];
    if (/^[a-f0-9]{24}$/i.test(search)) filter.$or.push({ _id: search });
  }
  return filter;
};
// CSV export behind admin auth; same status/search filter as the list.
app.get("/api/orders/export.csv", requireAdmin, async (req, res) => {
  const orders = await Order.find(orderFilter(req.query))
    .sort({ createdAt: -1 }).limit(5000).lean();
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="elliot-orders.csv"');
  res.send(buildOrdersCsv(orders));
});

app.get("/api/orders", requireAdmin, async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 20, maxLimit: 100 });
  const filter = orderFilter(req.query);
  const [total, orders, statusCounts] = await Promise.all([
    Order.countDocuments(filter),
    Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Order.aggregate([
      { $match: { checkoutState: { $in: ["", null] } } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
  ]);
  const ids = orders.flatMap((o) => o.items.map((i) => i.product)).filter(Boolean);
  const products = await Product.find({ _id: { $in: ids } }, "image").lean();
  const img = new Map(products.map((p) => [String(p._id), p.image]));
  for (const o of orders)
    for (const i of o.items) if (!i.image) i.image = img.get(String(i.product)) || "";
  const counts = { all: 0, pending: 0, preparing: 0, shipped: 0, delivered: 0, cancelled: 0 };
  for (const row of statusCounts) { counts[row._id] = row.count; counts.all += row.count; }
  res.json({ orders: orders.map(publicOrder), total, page, pages: Math.max(1, Math.ceil(total / limit)), limit, counts });
});

// Admin updates order status; only agreed transitions are allowed and
// cancellation restores per-size stock exactly once (atomic claim).
const ORDER_TRANSITIONS = {
  pending: ["preparing", "shipped", "cancelled"],
  preparing: ["shipped", "cancelled"],
  shipped: ["delivered"],
  delivered: [],
  cancelled: [],
};
app.patch("/api/orders/:id/status", requireAdmin, async (req, res) => {
  const next = String(req.body.status || "");
  const existing = await Order.findById(req.params.id).lean();
  if (!existing) return res.status(404).json({ error: "Order not found" });
  if (next === existing.status) {
    if (next === "cancelled" && existing.stockRestorePending) {
      try { return res.json(await cancelOrderWithStock(existing, [])); }
      catch { return res.status(503).json({ error: "Stock restore is pending; retry to finish" }); }
    }
    return res.json(existing);
  }
  if (!(ORDER_TRANSITIONS[existing.status] || []).includes(next))
    return res.status(400).json({ error: "That status change is not allowed" });
  if (next === "cancelled") {
    try {
      const done = await cancelOrderWithStock(existing, [existing.status]);
      if (!done) return res.status(409).json({ error: "Order changed; refresh and try again" });
      return res.json(done);
    } catch (err) {
      console.error("Admin cancel stock restore pending", String(existing._id), err.message);
      return res.status(503).json({ error: "Order cancelled; stock restore is pending. Retry to finish." });
    }
  }
  const updated = await Order.findOneAndUpdate(
    // No status move while an edit/checkout journal is in flight.
    { _id: existing._id, status: existing.status, ...noStockClaimInFlight },
    { $set: { status: next } },
    { returnDocument: "after" },
  );
  if (!updated) return res.status(409).json({ error: "Order changed; refresh and try again" });
  res.json(updated);
});

// ---------- Seed sample products ----------
async function renameCatalogue() {
  const all = await Product.find();
  for (const p of all) {
    const name = p.name.replace(/Instagram Suit Look (\d+)/, "Premium Suit Look $1").replace(/Formal Instagram Look (\d+)/, "Formal Suit Look $1").replace(/Zara /g, "").replace(/Instagram /g, "");
    const description = (p.description || "").replace(/ from the Zara Man collection/g, "").replace(/Zara Man /g, "").replace(/Zara /g, "").replace(/Instagram /g, "");
    if (name !== p.name || description !== p.description) { p.name = name; p.description = description; await p.save(); }
  }
}
app.post("/api/seed", requireAdmin, async (req, res) => {
  await renameCatalogue();
  const sample = require("./mens-catalog.json");
  const count = await Product.countDocuments();
  if (count > 0) {
    // Refresh catalogue prices; add per-size stock only where missing,
    // preserving each product's existing total for admin review.
    let updated = 0;
    for (const item of sample) {
      const matches = await Product.find({ name: item.name, category: item.category });
      for (const product of matches) {
        product.price = item.price;
        if (!Array.isArray(product.sizes) || !product.sizes.length) {
          product.sizes = normalizeSizes(item.sizes, product.stock, product.category, product.name);
          product.stock = totalStock(product);
        }
        await product.save();
        updated++;
      }
    }
    return res.json({ message: "Prices updated", count, updated });
  }
  await Product.deleteMany({});
  await Product.insertMany(sample.map((item) => {
    const sizes = normalizeSizes(item.sizes, item.stock, item.category, item.name);
    return { ...item, sizes, stock: totalStock({ sizes }) };
  }));
  res
    .status(201)
    .json({ message: "Sample products added", count: sample.length });
});

app.use((req, res) => {
  if (req.path.startsWith("/api/")) return res.status(404).json({ error: "Not found" });
  res.status(404).sendFile(path.join(__dirname, "public", "404.html"));
});
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === "entity.too.large" || err.status === 413)
    return res.status(413).json({ error: "Image is too large. Please choose an image under 2.8 MB." });
  console.error(err);
  res.status(err.status || 500).json({ error: "Something went wrong" });
});

async function main() {
  try {
    await connectDB();
    await Promise.all([User.init(), Product.init(), Order.init(),
      SiteRating.init(), StockOpLedger.init()]);
    // Resume any checkout journal interrupted by a crash/restart, then
    // keep sweeping; claims + tokens make this safe beside live traffic.
    recoverCheckoutOrders().catch((err) =>
      console.error("Checkout recovery failed", err.message));
    setInterval(() => {
      recoverCheckoutOrders().catch((err) =>
        console.error("Checkout recovery failed", err.message));
    }, 60 * 1000).unref();
    app.listen(PORT, () =>
      console.log("Server running on http://localhost:" + PORT),
    );
  } catch (err) {
    console.error("Failed:", err.message);
    process.exitCode = 1;
  }
}

if (require.main === module) main();
module.exports = app;
module.exports.helpers = { SIZE_LABELS, PAYMENT_METHODS, ORDER_TRANSITIONS, suggestedSizeLabels, distributeStock, normalizeSizes, totalStock, publicProduct, productFields, buildNewProduct, cleanText, safeNextPath, parsePagination, csvCell, buildOrdersCsv, validatePaymentMethod, validatePaymentProof, publicOrder, parseCheckoutItems, planOrderEdit, makeStockOps, runStockOps, insufficientStock, stockOpToken, noStockClaimInFlight, noStockOpsInFlight, planCompensationOps, recoverCheckoutOrders, mongoStockAdapter, applyOrderStockOps, compensateCheckoutOrder, sealCompensationJournal, stockOpAlreadyApplied,
  // Test-only: pause points inside applyOp for the MongoDB fencing
  // integration test. Pass null to clear.
  __setStockOpTestHooks: (hooks) => { stockOpTestHooks = hooks; } };
