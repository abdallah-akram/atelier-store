// Store dashboard backend. Run with: nodemon backend.js
require("dotenv").config({ quiet: true });
const express = require("express");
const path = require("path");
const connectDB = require("./db");
const { Product, Order } = require("./models");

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
const SESSION_SECRET =
  process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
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
const requireAdmin = (req, res, next) =>
  isAdmin(req) ? next() : res.status(401).json({ error: "Unauthorized" });
app.get("/admin/login", (req, res) => {
  if (isAdmin(req)) return res.redirect("/admin");
  res.send(
    `<!doctype html><html><head><meta charset="utf-8"><title>Admin Login</title><style>body{font-family:Inter,Arial;background:#efe7da;display:grid;place-items:center;height:100vh;margin:0}form{background:#fffaf2;padding:32px;border-radius:16px;box-shadow:0 20px 40px rgba(0,0,0,.12);width:320px}h1{font-family:Georgia;margin:0 0 16px}input,button{width:100%;padding:12px;border-radius:8px;border:1px solid #d8cbb8;box-sizing:border-box;margin:8px 0}button{background:#2b211a;color:#fff;cursor:pointer}</style></head><body><form method="post" action="/admin/login"><h1>Admin Login</h1><input name="username" placeholder="Username" required autofocus><input type="password" name="password" placeholder="Password" required><button>Login</button></form></body></html>`,
  );
});
app.post(
  "/admin/login",
  express.urlencoded({ extended: false }),
  (req, res) => {
    if (!ADMIN_PASSWORD)
      return res.status(500).send("ADMIN_PASSWORD is not set on the server.");
    const userOk = String(req.body.username || "") === ADMIN_USERNAME;
    const ok =
      userOk &&
      crypto.timingSafeEqual(
        Buffer.from(String(req.body.password || "").padEnd(64)),
        Buffer.from(ADMIN_PASSWORD.padEnd(64)),
      );
    if (!ok)
      return res
        .status(401)
        .send("Wrong password. <a href='/admin/login'>Try again</a>");
    res.setHeader(
      "Set-Cookie",
      `admin_session=${makeToken()}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200`,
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

// ---------- Products API (Add / Update / Delete) ----------
app.get("/api/products", async (req, res) => {
  const { search = "", category = "All", sort = "newest" } = req.query;
  const filter = {};
  if (category !== "All") filter.category = category;
  if (search)
    filter.$or = ["name", "description", "category"].map((f) => ({
      [f]: { $regex: search, $options: "i" },
    }));
  const sorts = {
    newest: { createdAt: -1 },
    "price-low": { price: 1 },
    "price-high": { price: -1 },
    rating: { rating: -1 },
    stock: { stock: -1 },
  };
  res.json(await Product.find(filter).sort(sorts[sort] || sorts.newest));
});

app.post("/api/products", requireAdmin, async (req, res) => {
  try {
    // The dashboard never sets the rating; customers do, through reviews
    delete req.body.rating;
    res.status(201).json(await Product.create(req.body));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put("/api/products/:id", requireAdmin, async (req, res) => {
  try {
    delete req.body.rating;
    // An empty image field means "keep the current photo"
    if (!req.body.image) delete req.body.image;
    const product = await Product.findByIdAndUpdate(req.params.id, req.body, {
      returnDocument: "after",
      runValidators: true,
    });
    if (!product) return res.status(404).json({ error: "Product not found" });
    res.json(product);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete("/api/products/:id", requireAdmin, async (req, res) => {
  await Product.findByIdAndDelete(req.params.id);
  res.json({ message: "Product deleted" });
});

// ---------- Stats API ----------
app.get("/api/stats", async (req, res) => {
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
  const { items } = req.body;
  if (!items || !items.length)
    return res.status(400).json({ error: "Cart is empty" });
  let total = 0;
  const orderItems = [];
  for (const item of items) {
    const product = await Product.findById(item.productId);
    if (!product || product.stock < item.quantity)
      return res
        .status(400)
        .json({
          error:
            "Not enough stock for " + (product ? product.name : "a product"),
        });
    product.stock -= item.quantity;
    await product.save();
    total += product.price * item.quantity;
    orderItems.push({
      product: product._id,
      name: product.name,
      price: product.price,
      quantity: item.quantity,
    });
  }
  const order = await Order.create({ items: orderItems, total });
  res.status(201).json(order);
});

app.get("/api/orders", requireAdmin, async (req, res) => {
  res.json(await Order.find().sort({ createdAt: -1 }).limit(10));
});

// ---------- Seed sample products ----------
app.post("/api/seed", requireAdmin, async (req, res) => {
  const count = await Product.countDocuments();
  if (count > 0) return res.json({ message: "Products already exist", count });
  const sample = require("./mens-catalog.json"); const _unused = [
    {
      name: "Wireless Headphones",
      price: 1499,
      category: "Electronics",
      stock: 24,
      description: "Bluetooth 5.3, noise cancelling, 40h battery",
    },
    {
      name: "Smart Watch Series 9",
      price: 3999,
      category: "Electronics",
      stock: 12,
      description: "Heart rate, GPS and sleep tracking",
    },
    {
      name: "Mechanical Keyboard",
      price: 1899,
      category: "Electronics",
      stock: 4,
      description: "RGB backlight, hot-swappable switches",
    },
    {
      name: "Oversized Hoodie",
      price: 649,
      category: "Clothes",
      stock: 40,
      description: "Heavy cotton, relaxed fit",
    },
    {
      name: "Running Shoes",
      price: 2299,
      category: "Clothes",
      stock: 18,
      description: "Lightweight mesh, foam sole",
    },
    {
      name: "Organic Honey 500g",
      price: 285,
      category: "Food",
      stock: 60,
      description: "Raw natural honey",
    },
    {
      name: "Ceramic Dinner Set",
      price: 1199,
      category: "Home",
      stock: 9,
      description: "16 pieces, matte finish",
    },
    {
      name: "Desk Lamp",
      price: 459,
      category: "Home",
      stock: 3,
      description: "Warm/cool light, USB powered",
    },
  ];
  await Product.deleteMany({}); await Product.insertMany(sample);
  res
    .status(201)
    .json({ message: "Sample products added", count: sample.length });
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
