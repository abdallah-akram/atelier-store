// Store dashboard backend. Run with: nodemon backend.js
require("dotenv").config({ quiet: true });
const express = require("express");
const path = require("path");
const connectDB = require("./db");
const { User, Product, Order, SiteRating } = require("./models");

const app = express();
const PORT = process.env.PORT || 3000;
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

// The 5mb limit lets the dashboard upload a product image from the device
app.use(express.json({ limit: "5mb" }));
app.use(express.static(path.join(__dirname, "public")));
// Admin dashboard is separate from the public store, same API and data

// ===== Admin security: password + signed session cookie =====
const crypto = require("crypto");
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || "admin";
// Stable across serverless instances/restarts so logins survive refresh
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
if (!process.env.SESSION_SECRET) console.warn("SESSION_SECRET not set");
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
// Clean login/register paths for the storefront
app.get("/login", (req, res) => res.redirect("/account.html"));
app.get("/register", (req, res) => res.redirect("/account.html#register"));

app.get("/admin/login", (req, res) => {
  if (isAdmin(req)) return res.redirect("/admin");
  res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Admin Login — Atelier Store</title><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet"><style>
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
<p class="eyebrow">Atelier Store · Admin</p>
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
    const ok =
      safeEqual(req.body.username || "", ADMIN_USERNAME) &&
      safeEqual(req.body.password || "", ADMIN_PASSWORD);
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

app.post("/api/auth/register", async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return res.status(400).json({ error: "Enter a valid name and email" });
    if (password.length < 6)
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

app.post("/api/auth/login", async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const user = await User.findOne({ email });
  if (!user || !checkPassword(req.body.password || "", user.passwordHash))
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
  if (typeof req.body.avatar === "string" && req.body.avatar.length < 300000)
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

app.get("/admin/orders.html", requireAdmin, (req, res) => res.sendFile(require("path").join(__dirname, "admin", "orders.html")));
// ---------- Products API (Add / Update / Delete) ----------
app.get("/api/products", async (req, res) => {
  const search = String(req.query.search || ""); const category = String(req.query.category || "All"); const sort = String(req.query.sort || "newest");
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
  res.json(
    await Product.find(filter)
      .sort(sorts[sort] || sorts.newest)
      .skip(skip)
      .limit(limit),
  );
});

app.get("/api/products/:id", async (req, res) => {
  try { const p = await Product.findById(req.params.id); if (!p) return res.status(404).json({error:"Product not found"}); res.json(p); }
  catch { res.status(404).json({error:"Product not found"}); }
});
// Only these fields may be written from the dashboard (no rating/reviewsCount)
const productFields = (body) => {
  const out = {};
  for (const f of ["name", "category", "description", "image"])
    if (body[f] !== undefined) out[f] = String(body[f]);
  for (const f of ["price", "stock"])
    if (body[f] !== undefined) out[f] = Number(body[f]);
  return out;
};

app.post("/api/products", requireAdmin, async (req, res) => {
  try {
    res.status(201).json(await Product.create(productFields(req.body)));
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
    res.json(product);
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
    byCategory[p.category] = (byCategory[p.category] || 0) + p.price * p.stock;
  });
  res.json({
    totalProducts: products.length,
    inventoryValue: products.reduce((s, p) => s + p.price * p.stock, 0),
    lowStock: products.filter((p) => p.stock <= 5).length,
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
    email: user ? user.email : String(delivery.email || "").trim(),
    phone: String(delivery.phone || "").trim(),
    phone2: String(delivery.phone2 || "").trim(),
    address: String(delivery.address || "").trim(),
    city: String(delivery.city || "").trim(),
    notes: String(delivery.notes || "").trim(),
  };
  if (!customer.name || !customer.phone || !customer.address || !customer.city)
    return res
      .status(400)
      .json({ error: "Enter your name, phone, address and city" });
  if (!Array.isArray(items) || !items.length)
    return res.status(400).json({ error: "Cart is empty" });
  // Merge duplicates and validate quantities before touching stock
  const wanted = new Map();
  for (const item of items) {
    const qty = Number(item && item.quantity);
    if (!item || !item.productId || !Number.isInteger(qty) || qty < 1 || qty > 99)
      return res.status(400).json({ error: "Invalid quantity" });
    wanted.set(String(item.productId) + "|" + String(item.size || ""), { productId: String(item.productId), size: String(item.size || ""), quantity: ((wanted.get(String(item.productId) + "|" + String(item.size || "")) || {}).quantity || 0) + qty });
  }
  const taken = [];
  try {
    let total = 0;
    const orderItems = [];
    for (const { productId, size, quantity } of wanted.values()) {
      // Atomic: only decrement when enough stock exists (no overselling)
      const product = await Product.findOneAndUpdate(
        { _id: productId, stock: { $gte: quantity } },
        { $inc: { stock: -quantity } },
        { returnDocument: "after" },
      );
      if (!product) throw new Error("Not enough stock for a product");
      taken.push({ productId, quantity });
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
      paymentMethod: String(req.body.paymentMethod || "Cash on delivery"),
      customer,
      items: orderItems,
      subtotal: total,
      shippingFee: fee,
      total: total + fee,
    });
    res.status(201).json(order);
  } catch (err) {
    // Roll back any stock already taken
    for (const { productId, quantity } of taken)
      await Product.findByIdAndUpdate(productId, { $inc: { stock: quantity } });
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
  order.status = "cancelled";
  order.cancelReason = String(req.body.reason || "").slice(0, 300);
  await order.save();
  for (const i of order.items)
    await Product.findByIdAndUpdate(i.product, { $inc: { stock: i.quantity } });
  res.json(order);
});

// Customer can edit quantities/remove items within 2 hours
app.post("/api/my-orders/:id/edit", async (req, res) => {
  const userId = currentUserId(req);
  if (!userId) return res.status(401).json({ error: "Not logged in" });
  const order = await Order.findOne({ _id: req.params.id, user: userId });
  if (!order) return res.status(404).json({ error: "Order not found" });
  if (order.status !== "pending" || Date.now() - new Date(order.createdAt).getTime() > 2 * 60 * 60 * 1000)
    return res.status(400).json({ error: "Editing window (2 hours) has passed. Please contact support." });
  const wanted = new Map();
  for (const item of req.body.items || []) {
    const qty = Number(item.quantity);
    if (!Number.isInteger(qty) || qty < 0 || qty > 99)
      return res.status(400).json({ error: "Invalid quantity" });
    if (qty > 0) wanted.set(String(item.productId), qty);
  }
  if (!wanted.size) return res.status(400).json({ error: "Order cannot be empty — cancel it instead" });
  // Return old stock, then take new stock
  for (const i of order.items)
    await Product.findByIdAndUpdate(i.product, { $inc: { stock: i.quantity } });
  const taken = [];
  try {
    let total = 0;
    const items = [];
    for (const { productId, size, quantity } of wanted.values()) {
      const product = await Product.findOneAndUpdate(
        { _id: productId, stock: { $gte: quantity } },
        { $inc: { stock: -quantity } },
        { returnDocument: "after" },
      );
      if (!product) throw new Error("Not enough stock for a product");
      taken.push({ productId, quantity });
      total += product.price * quantity;
      items.push({ product: product._id, name: product.name, image: product.image, price: product.price, quantity });
    }
    order.items = items;
    order.subtotal = total;
    order.shippingFee = shippingFee(order.customer.city, total);
    order.total = total + order.shippingFee;
    await order.save();
    res.json(order);
  } catch (err) {
    for (const { productId, quantity } of taken)
      await Product.findByIdAndUpdate(productId, { $inc: { stock: quantity } });
    for (const i of order.items)
      await Product.findByIdAndUpdate(i.product, { $inc: { stock: -i.quantity } });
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
  const order = await Order.findById(req.params.id);
  if (!order) return res.status(404).json({ error: "Order not found" });
  if (["pending", "shipped"].includes(order.status))
    for (const i of order.items)
      await Product.findByIdAndUpdate(i.product, { $inc: { stock: i.quantity } });
  await order.deleteOne();
  res.json({ message: "Order deleted" });
});

app.get("/api/orders", requireAdmin, async (req, res) => {
  const orders = await Order.find().sort({ createdAt: -1 }).limit(50).lean();
  // Fill product images for orders placed before images were stored
  const ids = orders.flatMap((o) => o.items.map((i) => i.product)).filter(Boolean);
  const products = await Product.find({ _id: { $in: ids } }, "image").lean();
  const img = new Map(products.map((p) => [String(p._id), p.image]));
  for (const o of orders)
    for (const i of o.items) if (!i.image) i.image = img.get(String(i.product)) || "";
  res.json(orders);
});

// Admin updates order status; customers follow it in My orders
app.patch("/api/orders/:id/status", requireAdmin, async (req, res) => {
  const allowed = ["pending", "shipped", "delivered", "cancelled"];
  if (!allowed.includes(req.body.status))
    return res.status(400).json({ error: "Invalid status" });
  const existing = await Order.findById(req.params.id);
  if (!existing) return res.status(404).json({ error: "Order not found" });
  if (req.body.status === "cancelled" && existing.status !== "cancelled")
    for (const i of existing.items) await Product.updateOne({_id:i.product},{$inc:{stock:i.quantity}});
  if (req.body.status !== "cancelled" && existing.status === "cancelled")
    for (const i of existing.items) await Product.updateOne({_id:i.product},{$inc:{stock:-i.quantity}});
  existing.status = req.body.status; await existing.save(); res.json(existing);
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
    // Refresh catalogue prices without touching stock or orders
    let updated = 0;
    for (const item of sample) {
      const r = await Product.updateMany(
        { name: item.name, category: item.category },
        { $set: { price: item.price } },
      );
      updated += r.modifiedCount;
    }
    return res.json({ message: "Prices updated", count, updated });
  }
  await Product.deleteMany({}); await Product.insertMany(sample);
  res
    .status(201)
    .json({ message: "Sample products added", count: sample.length });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: "Server error" });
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
