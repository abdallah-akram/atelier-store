// Store dashboard backend. Run with: nodemon backend.js
require("dotenv").config({ quiet: true });
const express = require("express");
const path = require("path");
const connectDB = require("./db");
const { User, Product, Order, SiteRating } = require("./models");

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
// The 5mb limit lets the dashboard upload a product image from the device
app.use(express.json({ limit: "5mb" }));
let dbReady = null;
app.use("/api", async (req, res, next) => {
  try {
    if (!dbReady) dbReady = connectDB();
    await dbReady;
    next();
  } catch (err) {
    dbReady = null;
    res.status(500).json({ error: "Database connection failed" });
  }
});
// Public static files are mounted after the /admin guard below, so the
// copy of the orders page under public/admin/ can never bypass admin login.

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
// Clean login/register paths for the storefront
app.get("/login", (req, res) => res.redirect("/account.html"));
app.get("/register", (req, res) => res.redirect("/account.html#register"));

app.get("/admin/login", (req, res) => {
  if (isAdmin(req)) return res.redirect("/admin");
  res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Admin Login — ELLIOT STORE</title><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet"><style>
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
<p class="eyebrow">ELLIOT STORE · Admin</p>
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
    res.redirect("/admin");
  },
);
app.post("/admin/logout", (req, res) => {
  res.setHeader("Set-Cookie", "admin_session=; HttpOnly; Path=/; Max-Age=0");
  res.redirect("/");
});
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
  if (["Shirts", "T-Shirts", "Hoodies", "Jackets", "Suits", "Sports", "Formal", "Semi Formal", "Casual"].includes(category))
    return ["S", "M", "L", "XL", "XXL"];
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
  const seen = new Set();
  const sizes = input.map((entry) => {
    const label = String(entry && entry.label || "").trim();
    const stock = Number(entry && entry.stock);
    if (!SIZE_LABELS.includes(label) || seen.has(label) || !Number.isInteger(stock) || stock < 0 || stock > 100000)
      throw new Error("Invalid sizes");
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
  return p;
};
async function ensureProductSizes(productId) {
  const product = await Product.findById(productId).lean();
  if (!product) return null;
  if (!Array.isArray(product.sizes) || !product.sizes.length) {
    const sizes = distributeStock(suggestedSizeLabels(product.category, product.name), product.stock);
    await Product.updateOne(
      { _id: productId, $or: [{ sizes: { $exists: false } }, { sizes: { $size: 0 } }] },
      { $set: { sizes, stock: totalStock({ sizes }) } },
    );
  }
  return product;
}
// Atomic per-size deduction: succeeds only if that size has enough stock.
async function deductSize(productId, size, quantity) {
  await ensureProductSizes(productId);
  return Product.findOneAndUpdate(
    { _id: productId, sizes: { $elemMatch: { label: size, stock: { $gte: quantity } } } },
    { $inc: { "sizes.$.stock": -quantity, stock: -quantity } },
    { returnDocument: "after" },
  );
}
async function restoreSize(productId, size, quantity) {
  if (!productId || !quantity) return;
  const label = SIZE_LABELS.includes(String(size)) ? String(size) : "One size";
  const r = await Product.updateOne(
    { _id: productId, "sizes.label": label },
    { $inc: { "sizes.$.stock": quantity, stock: quantity } },
  );
  if (!r.matchedCount)
    await Product.updateOne({ _id: productId }, { $push: { sizes: { label, stock: quantity } }, $inc: { stock: quantity } });
}
const restoreItems = async (items) => {
  for (const i of items || []) await restoreSize(i.product, i.size, i.quantity);
};
const PAYMENT_METHODS = ["Cash on delivery", "InstaPay", "Vodafone Cash"];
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
  const limit = Math.min(Math.max(Number(req.query.limit) || 500, 1), 500);
  const skip = Math.max(Number(req.query.skip) || 0, 0);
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
  if (body.sizes !== undefined || body.stock !== undefined) {
    const category = out.category || (existing && existing.category) || "";
    const name = out.name || (existing && existing.name) || "";
    out.sizes = normalizeSizes(body.sizes, body.stock, category, name);
    out.stock = totalStock(out);
  }
  return out;
};

app.post("/api/products", requireAdmin, async (req, res) => {
  try {
    const existing = await Product.findById(req.params.id).lean();
    if (!existing) return res.status(404).json({ error: "Product not found" });
    const data = productFields(req.body, existing);
    if (!data.sizes) { data.sizes = normalizeSizes(null, 0, data.category, data.name); data.stock = 0; }
    res.status(201).json(publicProduct(await Product.create(data), true));
  } catch (err) {
    res.status(400).json({ error: "Invalid request" });
  }
});

app.put("/api/products/:id", requireAdmin, async (req, res) => {
  try {
    const data = productFields(req.body);
    // An empty image field means "keep the current photo"
    if (!data.image) delete data.image;
    const product = await Product.findByIdAndUpdate(req.params.id, data, {
      returnDocument: "after",
      runValidators: true,
    });
    if (!product) return res.status(404).json({ error: "Product not found" });
    res.json(publicProduct(product, true));
  } catch (err) {
    res.status(400).json({ error: "Invalid request" });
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
  const orders = await Order.find();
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
  const user = userId ? await User.findById(userId) : null;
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
  if (!Array.isArray(items) || !items.length)
    return res.status(400).json({ error: "Cart is empty" });
  const paymentMethod = String(req.body.paymentMethod || "Cash on delivery");
  if (!PAYMENT_METHODS.includes(paymentMethod))
    return res.status(400).json({ error: "Choose a payment method" });
  // Merge duplicates and validate quantities before touching stock
  const wanted = new Map();
  for (const item of items) {
    const qty = item && item.quantity;
    if (!item || !item.productId || !Number.isInteger(qty) || qty < 1 || qty > 99)
      return res.status(400).json({ error: "Invalid quantity" });
    if (!SIZE_LABELS.includes(String(item.size || "")))
      return res.status(400).json({ error: "Choose a size for every item" });
    wanted.set(String(item.productId) + "|" + String(item.size || ""), { productId: String(item.productId), size: String(item.size || ""), quantity: ((wanted.get(String(item.productId) + "|" + String(item.size || "")) || {}).quantity || 0) + qty });
  }
  const taken = [];
  try {
    let total = 0;
    const orderItems = [];
    for (const { productId, size, quantity } of wanted.values()) {
      // Atomic per-size deduction (no overselling, no default size)
      const product = await deductSize(productId, size, quantity);
      if (!product) throw new Error("Not enough stock for a product");
      taken.push({ productId, size, quantity });
      total += product.price * quantity;
      orderItems.push({
        product: product._id,
        name: product.name,
        image: product.image,
        price: product.price,
        quantity,
        size,
      });
    }
    const fee = shippingFee(customer.city, total);
    const order = await Order.create({
      user: user ? user._id : undefined,
      paymentMethod,
      customer,
      items: orderItems,
      subtotal: total,
      shippingFee: fee,
      total: total + fee,
    });
    res.status(201).json(order);
  } catch (err) {
    // Roll back any stock already taken
    for (const t of taken) await restoreSize(t.productId, t.size, t.quantity);
    res.status(400).json({ error: "Invalid request" });
  }
});

app.get("/api/my-orders", async (req, res) => {
  const userId = currentUserId(req);
  if (!userId) return res.status(401).json({ error: "Not logged in" });
  res.json(
    await Order.find({ user: userId }).sort({ createdAt: -1 }).limit(20),
  );
});

// Customer can cancel within 2 hours of ordering; after that, support
app.post("/api/my-orders/:id/cancel", async (req, res) => {
  const userId = currentUserId(req);
  if (!userId) return res.status(401).json({ error: "Not logged in" });
  const order = await Order.findOne({ _id: req.params.id, user: userId });
  if (!order) return res.status(404).json({ error: "Order not found" });
  if (order.status !== "pending")
    return res.status(400).json({ error: "This order can no longer be cancelled online. Please contact support." });
  if (Date.now() - new Date(order.createdAt).getTime() > 2 * 60 * 60 * 1000)
    return res.status(400).json({ error: "Cancellation window (2 hours) has passed. Please contact support." });
  const claimed = await Order.findOneAndUpdate(
    { _id: order._id, user: userId, status: "pending" },
    { $set: { status: "cancelled", cancelReason: cleanText(req.body.reason, 300) } },
    { returnDocument: "after" },
  );
  if (!claimed) return res.status(400).json({ error: "This order can no longer be cancelled online. Please contact support." });
  await restoreItems(claimed.items);
  res.json(claimed);
});

// Customer can edit quantities/remove items within 2 hours.
// Size is part of each line's identity and is preserved; only quantity
// deltas move stock, atomically per size.
app.post("/api/my-orders/:id/edit", async (req, res) => {
  const userId = currentUserId(req);
  if (!userId) return res.status(401).json({ error: "Not logged in" });
  const order = await Order.findOne({ _id: req.params.id, user: userId });
  if (!order) return res.status(404).json({ error: "Order not found" });
  if (order.status !== "pending" || Date.now() - new Date(order.createdAt).getTime() > 2 * 60 * 60 * 1000)
    return res.status(400).json({ error: "Editing window (2 hours) has passed. Please contact support." });
  const wanted = new Map();
  for (const item of req.body.items || []) {
    const qty = item && item.quantity;
    const size = String(item && item.size || "");
    if (!item || !item.productId || !SIZE_LABELS.includes(size) || !Number.isInteger(qty) || qty < 0 || qty > 99)
      return res.status(400).json({ error: "Invalid quantity or size" });
    wanted.set(String(item.productId) + "|" + size, qty);
  }
  const lines = order.items.map((i) => {
    const key = String(i.product) + "|" + String(i.size || "One size");
    return { item: i, quantity: wanted.has(key) ? wanted.get(key) : i.quantity };
  });
  if (!lines.some((l) => l.quantity > 0))
    return res.status(400).json({ error: "Order cannot be empty — cancel it instead" });
  const taken = [];
  try {
    for (const { item, quantity } of lines) {
      const delta = quantity - item.quantity;
      if (delta > 0) {
        const product = await deductSize(item.product, item.size || "One size", delta);
        if (!product) throw new Error("Not enough stock for a product");
        taken.push({ productId: item.product, size: item.size || "One size", quantity: delta });
      }
    }
    for (const { item, quantity } of lines)
      if (quantity < item.quantity)
        await restoreSize(item.product, item.size || "One size", item.quantity - quantity);
    order.items = lines.filter((l) => l.quantity > 0).map(({ item, quantity }) => ({
      product: item.product, name: item.name, image: item.image,
      price: item.price, quantity, size: item.size || "One size",
    }));
    order.subtotal = order.items.reduce((sum, i) => sum + i.price * i.quantity, 0);
    order.shippingFee = shippingFee(order.customer.city, order.subtotal);
    order.total = order.subtotal + order.shippingFee;
    await order.save();
    res.json(order);
  } catch (err) {
    for (const t of taken) await restoreSize(t.productId, t.size, t.quantity);
    res.status(400).json({ error: "Invalid request" });
  }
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

// Admin can delete an order entirely (stock restored if not delivered/cancelled)
app.delete("/api/orders/:id", requireAdmin, async (req, res) => {
  const order = await Order.findByIdAndDelete(req.params.id);
  if (!order) return res.status(404).json({ error: "Order not found" });
  if (["pending", "preparing", "shipped"].includes(order.status))
    await restoreItems(order.items);
  res.json({ message: "Order deleted" });
});

app.get("/api/orders", requireAdmin, async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const status = typeof req.query.status === "string" ? req.query.status : "";
  const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 80) : "";
  const filter = {};
  if (["pending", "preparing", "shipped", "delivered", "cancelled"].includes(status)) filter.status = status;
  if (search) {
    const safe = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = [
      { "customer.phone": { $regex: safe, $options: "i" } },
      { "customer.name": { $regex: safe, $options: "i" } },
    ];
    if (/^[a-f0-9]{6,24}$/i.test(search)) filter.$or.push({ _id: search.length === 24 ? search : undefined });
    filter.$or = filter.$or.filter((x) => Object.values(x)[0] !== undefined);
  }
  const [total, orders, statusCounts] = await Promise.all([
    Order.countDocuments(filter),
    Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Order.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
  ]);
  const ids = orders.flatMap((o) => o.items.map((i) => i.product)).filter(Boolean);
  const products = await Product.find({ _id: { $in: ids } }, "image").lean();
  const img = new Map(products.map((p) => [String(p._id), p.image]));
  for (const o of orders)
    for (const i of o.items) if (!i.image) i.image = img.get(String(i.product)) || "";
  const counts = { all: 0, pending: 0, preparing: 0, shipped: 0, delivered: 0, cancelled: 0 };
  for (const row of statusCounts) { counts[row._id] = row.count; counts.all += row.count; }
  res.json({ orders, total, page, pages: Math.max(1, Math.ceil(total / limit)), limit, counts });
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
  if (next === existing.status) return res.json(existing);
  if (!(ORDER_TRANSITIONS[existing.status] || []).includes(next))
    return res.status(400).json({ error: "That status change is not allowed" });
  const updated = await Order.findOneAndUpdate(
    { _id: existing._id, status: existing.status },
    { $set: { status: next } },
    { returnDocument: "after" },
  );
  if (!updated) return res.status(409).json({ error: "Order changed; refresh and try again" });
  if (next === "cancelled") await restoreItems(updated.items);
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
  console.error(err);
  res.status(err.status || 500).json({ error: "Something went wrong" });
});

async function main() {
  try {
    await connectDB();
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
module.exports.helpers = { SIZE_LABELS, PAYMENT_METHODS, ORDER_TRANSITIONS, suggestedSizeLabels, distributeStock, normalizeSizes, totalStock, publicProduct, productFields, cleanText };
