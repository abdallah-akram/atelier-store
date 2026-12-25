// Favicon on every page
if (!document.querySelector('link[rel="icon"]')) {
  const fav = document.createElement("link");
  fav.rel = "icon";
  fav.type = "image/png";
  fav.sizes = "64x64";
  fav.href = "/favicon.png?v=cream1";
  document.head.appendChild(fav);
}
let editingId = null;
let allProducts = [];
// Cart survives moving between section pages, and each account
// keeps its own cart (guests get a separate one)
let currentUser = null;
let cartKey = "atelier-cart-guest";
const readCart = (key) => {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
let cart = readCart(cartKey);
const saveCart = () => {
  try {
    localStorage.setItem(cartKey, JSON.stringify(cart));
  } catch {}
};
let activeCategory = ["Home", "Dashboard"].includes(document.body.dataset.page)
  ? "All"
  : document.body.dataset.page || "All";
let deleteId = null;

const photos = {};
const starSvg =
  '<svg viewBox="0 0 24 24"><path d="M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.2 5.9 20.6l1.4-6.8L2.2 9.1l6.9-.8z"/></svg>';
const bagSvg =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 8h15l-1.5 9h-12z"/><path d="M6 8 5 3H2"/><circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/></svg>';
const trashSvg =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13"/></svg>';
const categories = [
  "All",
  "Formal",
  "Semi Formal",
  "Casual",
  "Sports",
  "Bags",
  "Accessories",
  "Shirts",
  "T-Shirts",
  "Hoodies",
  "Jackets",
  "Trousers",
  "Shoes",
  "Suits",
  "Ties",
];
const fmt = (n) => Number(n).toLocaleString() + " EGP";
const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
const $ = (id) => document.getElementById(id);

function toast(msg) {
  const t = $("toast");
  if (!t) { console.log(msg); return; }
  t.textContent = msg;
  t.className = "toast show";
  setTimeout(() => (t.className = "toast"), 2700);
}

function animateCount(id, target) {
  const el = $(id);
  const start = Number(el.dataset.v || 0);
  const t0 = performance.now();
  function step(t) {
    const p = Math.min((t - t0) / 700, 1);
    el.textContent = Math.round(start + (target - start) * p).toLocaleString();
    if (p < 1) requestAnimationFrame(step);
    else el.dataset.v = target;
  }
  requestAnimationFrame(step);
}

function renderChips() {
  $("chips").innerHTML = categories
    .map(
      (c) =>
        `<button class="chip ${c === activeCategory ? "active" : ""}" onclick="setCategory('${c}')">${c === "All" ? "All products" : c}</button>`,
    )
    .join("");
}
function setCategory(c) {
  activeCategory = c;
  renderChips();
  loadProducts();
}

const formalTypes = [
  "Suit",
  "Tuxedo",
  "Tie",
  "Oxford Shirt",
  "Formal Trousers",
  "Formal Shoes",
  "Formal Belt",
  "Oxford Shoes",
  "Derby Shoes",
];
const semiTypes = [
  "Linen Shirt",
  "Striped Shirt",
  "Flannel Check Shirt",
  "Blazer",
  "Chino Trousers",
  "Corduroy Trousers",
  "Loafers",
  "Leather Jacket",
  "Layered Look",
  "Polo Shirt",
  "White Sneakers",
  "Canvas Shoes",
  "Minimal Sneakers",
  "Leather Sneakers",
];
const sportsTypes = [
  "Track Jacket",
  "Gym Tee",
  "Training Shorts",
  "Running Shoes",
  "Sport Watch",
  "Sweatpants",
  "Gym Bag",
  "Shaker",
  "Lifting Straps",
  "Gym Gloves",
];
function styleOf(p) {
  if (p.category === "Sports" || sportsTypes.some((t) => p.name.includes(t)))
    return "Sports";
  if (p.category === "Bags") return "Bags";
  if (p.category === "Watches" || p.category === "Accessories")
    return "Accessories";
  if (
    p.category === "Suits" ||
    p.category === "Ties" ||
    formalTypes.some((t) => p.name.includes(t))
  )
    return "Formal";
  if (semiTypes.some((t) => p.name.includes(t))) return "Semi Formal";
  return "Casual";
}
const isAdmin = document.body.dataset.page === "Dashboard";
const imgPrefix = location.pathname.includes("/admin") ? "../" : "";
const imgSrc = (p) =>
  !p
    ? imgPrefix + "images/preview-placeholder2.jpg"
    : p.startsWith("data:") || p.startsWith("http")
      ? p
      : imgPrefix + p;
const selectedSizes = {};
const suggestedLabels = (p) => {
  if (["Bags", "Accessories", "Watches", "Ties"].includes(p.category)) return ["One size"];
  if (p.category === "Shoes") return ["40","41","42","43","44","45"];
  if (p.category === "Trousers") return ["30","32","34","36","38"];
  if (["Shirts","T-Shirts","Hoodies","Jackets","Suits","Sports","Formal","Semi Formal","Casual"].includes(p.category)) return ["S","M","L","XL","XXL"];
  const t = (p.category + " " + p.name).toLowerCase();
  if (/watch|bag|\btie\b|\bbelt\b|sunglasses|\bcap\b|accessories/.test(t)) return ["One size"];
  if (/shoe|running|loafer|oxford|derby|sneaker/.test(t)) return ["40","41","42","43","44","45"];
  if (/trouser|jeans|pants|shorts/.test(t)) return ["30","32","34","36","38"];
  return ["S","M","L","XL","XXL"];
};
const productSizes = (p) =>
  Array.isArray(p.sizes) && p.sizes.length
    ? p.sizes
    : suggestedLabels(p).map((label) => ({ label, available: Number(p.stock) > 0, stock: p.stock }));
const productInStock = (p) =>
  typeof p.inStock === "boolean" ? p.inStock : productSizes(p).some((x) => x.available || Number(x.stock) > 0);
function selectSize(id, label, btn) {
  selectedSizes[id] = label;
  const card = btn.closest(".product");
  card.querySelectorAll(".size-circle").forEach((b) => {
    b.classList.toggle("selected", b.dataset.size === label);
    b.setAttribute("aria-pressed", b.dataset.size === label ? "true" : "false");
  });
  const add = card.querySelector(".pbtn.add");
  if (add) add.disabled = false;
}
function productCard(p, i) {
  const sizes = productSizes(p);
  const inStock = productInStock(p);
  const stockText = !inStock ? "Out of stock" : p.lowStock ? "Low stock" : typeof p.stock === "number" ? p.stock + " in stock" : "In stock";
  return `
    <article class="product" style="animation-delay:${Math.min(i, 12) * 40}ms">
      <div class="cover">
        <a href="product.html?id=${esc(p._id)}"><img src="${esc(imgSrc(p.image))}" alt="${esc(p.name)}" width="640" height="800" loading="lazy" decoding="async" onerror="this.onerror=null;this.src=imgPrefix+'images/preview-placeholder2.jpg'" /></a>
        <span class="cat">${esc(p.category)}</span><span class="rate">${p.rating ? starSvg + esc(p.rating) + " (" + esc(p.reviewsCount || 0) + " reviews)" : "No ratings yet"}</span>
      </div>
      <div class="pbody">
        <div class="pname"><a href="product.html?id=${esc(p._id)}" style="color:inherit;text-decoration:none">${esc(p.name)}</a></div>
        <div class="pdesc">${esc(p.description || "Men's essential from our store.")}</div>
        <div class="prow"><span class="price">${Number(p.price).toLocaleString()} <small>EGP</small></span>
        <span class="stock ${p.lowStock ? "low" : ""}">${stockText}</span></div>
        <div class="size-circles" role="group" aria-label="Choose a size">
          ${sizes.map((x) => {
            const available = x.available !== false && (x.stock === undefined || Number(x.stock) > 0);
            return `<button type="button" class="size-circle${x.label === "One size" ? " one-size" : ""}" data-size="${esc(x.label)}" aria-pressed="false" ${available ? "" : "disabled"} onclick="selectSize('${esc(p._id)}','${esc(x.label)}',this)">${esc(x.label)}</button>`;
          }).join("")}
        </div>
        <div class="pactions">
          <button class="pbtn add" disabled onclick="addToCart('${esc(p._id)}')">${bagSvg}Add to cart</button>
          ${isAdmin ? `<button class="pbtn edit" onclick="editProduct('${esc(p._id)}')">Update</button><button class="pbtn del" onclick="askDelete('${esc(p._id)}')">${trashSvg}</button>` : ""}
        </div>
        <div class="size-hint">${inStock ? "Choose a size first" : "Out of stock"}</div>
      </div>
    </article>`;
}
function renderProducts() {
  if (document.body.dataset.page === "Home") {
    const featured = [...allProducts]
      .sort((a, b) => (b.rating || 0) - (a.rating || 0))
      .slice(0, 9);
    $("productsGrid").innerHTML =
      `<div class="products">${featured.map(productCard).join("")}</div>`;
    return;
  }
  $("emptyState").style.display = allProducts.length ? "none" : "block";
  const cats = [
    "Suits",
    "Ties",
    "Shirts",
    "T-Shirts",
    "Hoodies",
    "Jackets",
    "Trousers",
    "Shoes",
    "Sports",
    "Bags",
    "Watches",
    "Accessories",
  ];
  const subType = (p) => {
    if (p.name.includes("Formal Belt")) return "Formal Belts";
    if (p.category === "Accessories")
      return p.name.includes("Sunglasses")
        ? "Sunglasses"
        : p.name.includes("Belt")
          ? "Belts"
          : p.name.includes("Cap")
            ? "Caps"
            : "Accessories";
    if (p.category === "Watches") return "Watches";
    if (styleOf(p) === "Sports")
      return sportsTypes.find((t) => p.name.includes(t)) || "Sports";
    return p.category;
  };
  const subOrder = [
    "Suits",
    "Shirts",
    "Jackets",
    "T-Shirts",
    "Hoodies",
    "Trousers",
    "Shoes",
    "Track Jacket",
    "Gym Tee",
    "Training Shorts",
    "Running Shoes",
    "Sweatpants",
    "Bags",
    "Watches",
    "Sunglasses",
    "Caps",
    "Belts",
    "Formal Belts",
    "Ties",
    "Gym Bag",
    "Shaker",
    "Lifting Straps",
    "Gym Gloves",
    "Sport Watch",
    "Accessories",
    "Sports",
  ];
  const sortSubs = (subs) =>
    subs.sort(
      (a, b) =>
        (subOrder.indexOf(a) + 1 || 99) - (subOrder.indexOf(b) + 1 || 99),
    );
  const section = (cat, items) =>
    items.length
      ? `<section class="cat-section"><div class="cat-head"><h3>${esc(cat)}</h3><span>${items.length} products</span></div><div class="products">${items.map(productCard).join("")}</div></section>`
      : "";
  const hc = document.getElementById("heroCount");
  if ($("search").value || $("sort").value.startsWith("price")) {
    if (hc) hc.textContent = allProducts.length;
    $("productsGrid").innerHTML =
      `<div class="products">${allProducts.map(productCard).join("")}</div>`;
    return;
  }
  if (
    [
      "Formal",
      "Semi Formal",
      "Casual",
      "Sports",
      "Bags",
      "Accessories",
    ].includes(activeCategory)
  ) {
    const items = allProducts.filter((p) => styleOf(p) === activeCategory);
    if (hc) hc.textContent = items.length;
    const subs = sortSubs([...new Set(items.map(subType))]);
    $("productsGrid").innerHTML = subs
      .map((cat) =>
        section(
          cat,
          items.filter((p) => subType(p) === cat),
        ),
      )
      .join("");
    return;
  }
  if (activeCategory !== "All") {
    if (hc) hc.textContent = allProducts.length;
    $("productsGrid").innerHTML = section(activeCategory, allProducts);
    return;
  }
  $("productsGrid").innerHTML = [
    "Formal",
    "Semi Formal",
    "Casual",
    "Sports",
    "Bags",
    "Accessories",
  ]
    .map((style) => {
      const items = allProducts.filter((p) => styleOf(p) === style);
      const title = style;
      return (
        `<section class="style-section"><div class="style-head"><h2>${esc(title)}</h2><span>${items.length} products</span></div>` +
        sortSubs([...new Set(items.map(subType))])
          .map((cat) =>
            section(
              cat,
              items.filter((p) => subType(p) === cat),
            ),
          )
          .join("") +
        `</section>`
      );
    })
    .join("");
}

let loadingProducts=false;
async function loadProducts() { if(loadingProducts) return; loadingProducts=true; try{ return await loadProductsInner(); } finally { loadingProducts=false; } }
async function loadProductsInner() {
  const q = new URLSearchParams({
    search: $("search").value,
    category: [
      "Formal",
      "Semi Formal",
      "Casual",
      "Sports",
      "Bags",
      "Accessories",
    ].includes(activeCategory)
      ? "All"
      : activeCategory,
    sort: $("sort").value,
  });
  allProducts = await (await fetch("/api/products?" + q)).json();
  renderProducts();
}

async function loadStats() {
  if (!$("chart")) {
    const q = new URLSearchParams({ category: "All" });
    const all = await (await fetch("/api/products?" + q)).json();
    $("heroCount").textContent = all.length;
    return;
  }
  const s = await (await fetch("/api/stats")).json();
  animateCount("totalProducts", s.totalProducts);
  $("heroCount").textContent = s.totalProducts;
  animateCount("inventoryValue", s.inventoryValue);
  animateCount("totalOrders", s.totalOrders);
  animateCount("revenue", s.revenue);
  animateCount("lowStock", s.lowStock);
  const entries = Object.entries(s.byCategory);
  const max = Math.max(...entries.map((e) => e[1]), 1);
  $("chart").innerHTML = entries.length
    ? entries
        .map(
          ([cat, val]) => `<div class="bar-row"><span>${esc(cat)}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${(val / max) * 100}%"></div></div>
        <span class="bar-value">${fmt(val)}</span></div>`,
        )
        .join("")
    : '<p class="muted">No data yet — add products to see the chart.</p>';
  const ordersData = await (await fetch("/api/orders?limit=5")).json(); const orders = Array.isArray(ordersData) ? ordersData : ordersData.orders || [];
  $("recentOrders").innerHTML = orders.length
    ? orders.slice(0, 5).map((o) =>
        `<a class="order-line" href="/admin/orders.html" style="text-decoration:none;color:inherit;cursor:pointer">
          <span><strong>#${String(o._id).slice(-6).toUpperCase()}</strong> · ${esc(o.customer?.name || "Customer")}<br>
          <small>${o.items.reduce((a, i) => a + i.quantity, 0)} item(s) · ${new Date(o.createdAt).toLocaleDateString()}</small></span>
          <span style="text-align:right"><strong>${fmt(o.total)}</strong><br>
          <small style="text-transform:capitalize;font-weight:700;color:${{pending:"#b8860b",preparing:"#7c5cbf",shipped:"#2563eb",delivered:"#2e7d32",cancelled:"#b4552d"}[o.status]}">${esc(o.status)}</small></span>
        </a>`).join("") +
      `<a href="/admin/orders.html" style="display:block;text-align:center;margin-top:14px;font-weight:700;color:#b4552d;text-decoration:none">View all orders →</a>`
    : '<p class="muted">No orders yet.</p>';
}

async function refresh() {
  await loadProducts();
  await loadStats();
}

// ---------- Search / Sort ----------
let searchTimer;
$("search")?.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadProducts, 250);
});
$("search")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    loadProducts();
    document
      .getElementById("productsSection")
      .scrollIntoView({ behavior: "smooth" });
  }
});
$("navSearch")?.addEventListener("click", (e) => {
  if (e.target.id !== "search") $("search").focus();
  if ($("search").value)
    document
      .getElementById("productsSection")
      .scrollIntoView({ behavior: "smooth" });
});
$("sort")?.addEventListener("change", loadProducts);

// ---------- Live preview ----------
function updatePreview() {
  $("previewName").textContent = $("name").value || "Product preview";
  $("previewPrice").textContent = fmt($("price").value || 0);
  $("previewImg").src = imgSrc($("image").value);
}
if ($("productForm"))
  ["name", "price", "category", "image"].forEach((id) =>
    $(id).addEventListener("input", updatePreview),
  );

// ---------- Add / Update ----------
function stopEditing() {
  editingId = null;
  $("formTitle").textContent = "Add a product";
  $("submitBtn").textContent = "Add to store";
  $("cancelBtn").style.display = "none";
  $("productForm").reset();
  updatePreview();
}
if ($("cancelBtn")) $("cancelBtn").onclick = stopEditing;

if ($("productForm") && !$("sizes")) {
  const wrap = document.createElement("div");
  wrap.className = "sizes-field";
  wrap.innerHTML = '<span class="sizes-title">Sizes and stock per size</span>'
    + '<div class="size-chips" id="sizeChips"></div>'
    + '<button type="button" class="size-add" id="sizeAdd">+ Add size</button>'
    + '<textarea id="sizes" hidden aria-hidden="true"></textarea>'
    + '<small class="sizes-help">Suggested sizes are filled by category. Edit each label and its stock; total stock is derived automatically.</small>';
  $("productForm").appendChild(wrap);
  const chips = wrap.querySelector("#sizeChips");
  const syncSizes = () => {
    $("sizes").value = [...chips.querySelectorAll(".size-chip")].map((chip) => {
      const label = chip.querySelector(".size-label").value.trim();
      const stock = Math.max(0, Number(chip.querySelector(".size-stock").value) || 0);
      return label ? label + ": " + stock : "";
    }).filter(Boolean).join(", ");
  };
  const addChip = (label = "", stock = 0) => {
    const chip = document.createElement("span");
    chip.className = "size-chip";
    chip.innerHTML = '<input class="size-label" aria-label="Size label"><span class="size-colon">:</span>'
      + '<input class="size-stock" type="number" min="0" step="1" aria-label="Stock for size">'
      + '<button type="button" class="size-remove" aria-label="Remove size" title="Remove size">&times;</button>';
    chip.querySelector(".size-label").value = label;
    chip.querySelector(".size-stock").value = stock;
    chip.addEventListener("input", syncSizes);
    chip.querySelector(".size-remove").onclick = () => { chip.remove(); syncSizes(); };
    chips.appendChild(chip);
  };
  window.__renderSizeChips = () => {
    chips.innerHTML = "";
    ($("sizes").value || "").split(/[,\n]/).map((x) => x.trim()).filter(Boolean).forEach((part) => {
      const [label, stock] = part.split(":").map((x) => (x || "").trim());
      if (label) addChip(label, Number(stock) || 0);
    });
    if (!chips.children.length) addChip("One size", 0);
    syncSizes();
  };
  wrap.querySelector("#sizeAdd").onclick = () => { addChip("", 0); syncSizes(); chips.lastChild.querySelector(".size-label").focus(); };
  const suggest = () => {
    if ($("sizes").value.trim()) { window.__renderSizeChips(); return; }
    const labels = suggestedLabels({ category: $("category").value, name: $("name").value });
    $("sizes").value = labels.map((label) => label + ": 0").join(", ");
    window.__renderSizeChips();
  };
  $("category").addEventListener("change", () => { $("sizes").value = ""; suggest(); });
  suggest();
}
const parseSizesInput = () => {
  const raw = $("sizes") ? $("sizes").value.trim() : "";
  if (!raw) return undefined;
  return raw.split(/[,\n]/).map((part) => {
    const [label, stock] = part.split(":").map((x) => x.trim());
    return { label, stock: Number(stock) };
  }).filter((x) => x.label);
};
if ($("productForm"))
  $("productForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const data = {
      name: $("name").value,
      description: $("description").value,
      price: Number($("price").value),
      category: $("category").value,
      stock: Number($("stock").value),
      sizes: parseSizesInput(),
      image: $("image").value,
    };
    try {
      const res = await fetch(editingId ? "/api/products/" + editingId : "/api/products", {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) return toast(result.error || "Could not save the product");
      toast(editingId ? "Product updated" : "Product added to the store");
    } catch {
      return toast("Could not save the product. Check your connection and try again.");
    }
    stopEditing();
    refresh();
  });

function editProduct(id) {
  if (!$("productForm")) {
    location.href = "index.html";
    return;
  }
  const p = allProducts.find((x) => x._id === id);
  editingId = id;
  $("name").value = p.name;
  $("description").value = p.description || "";
  $("price").value = p.price;
  $("category").value = p.category;
  $("stock").value = typeof p.stock === "number" ? p.stock : "";
  if ($("sizes")) { $("sizes").value = productSizes(p).map((x) => x.label + ": " + (x.stock ?? 0)).join(", "); window.__renderSizeChips?.(); }
  $("image").value = p.image || "";
  $("formTitle").textContent = "Update Product";
  $("submitBtn").textContent = "Save changes";
  $("cancelBtn").style.display = "block";
  updatePreview();
  document
    .querySelector(".form-card")
    .scrollIntoView({ behavior: "smooth", block: "start" });
  $("name").focus();
  toast("Editing: " + p.name);
}

// ---------- Delete with custom modal ----------
function askDelete(id) {
  deleteId = id;
  const p = allProducts.find((x) => x._id === id);
  $("modalText").textContent =
    '"' + p.name + '" will be removed from the store.';
  $("modalOverlay").classList.add("open");
}
if($("modalCancel"))$("modalCancel").onclick = () => $("modalOverlay").classList.remove("open");
if($("modalConfirm"))$("modalConfirm").onclick = async () => {
  const res = await fetch("/api/products/" + deleteId, { method: "DELETE" });
  $("modalOverlay").classList.remove("open");
  toast(res.ok ? "Product deleted" : "Could not delete the product");
  refresh();
};

// ---------- Cart ----------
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
const cartSubtotal = () => cart.reduce((a, i) => a + i.price * i.quantity, 0);
const cartShipping = () => {
  const subtotal = cartSubtotal();
  if (!subtotal || subtotal >= 5000) return 0;
  const city = $("deliveryCity") ? $("deliveryCity").value : "Cairo & Giza";
  return SHIPPING[city] ?? SHIPPING.Other;
};
function renderCart() {
  saveCart();
  if (!$("cartItems") || !$("cartCount") || !$("cartTotal")) return;
  $("cartCount").textContent = cart.reduce((a, i) => a + i.quantity, 0);
  const subtotal = cartSubtotal();
  const fee = cartShipping();
  if ($("cartSubtotal")) $("cartSubtotal").textContent = fmt(subtotal);
  if ($("cartShipping"))
    $("cartShipping").textContent =
      subtotal && fee === 0 ? "Free" : fmt(fee);
  $("cartTotal").textContent = fmt(subtotal + fee);
  $("cartItems").innerHTML = cart.length
    ? cart
        .map(
          (i) => `<div class="cart-item"><img src="${esc(imgSrc(i.image))}" alt="" />
        <div><div class="ci-name">${esc(i.name)}</div><div class="ci-size">Size: ${esc(i.size || "One size")}</div><div class="ci-price">${fmt(i.price)}</div></div>
        <div class="qty"><button onclick="changeQty('${esc(i._id)}',-1,'${esc(i.size||"")}')">−</button><strong>${i.quantity}</strong><button onclick="changeQty('${esc(i._id)}',1,'${esc(i.size||"")}')">+</button></div></div>`,
        )
        .join("")
    : '<p class="muted" style="text-align:center;padding:30px 0">Your cart is empty.</p>';
}
function addToCart(id) {
  const p = allProducts.find((x) => x._id === id);
  const size = selectedSizes[id] || "";
  if (!p || !size) return toast("Choose a size first");
  const sizeInfo = productSizes(p).find((x) => x.label === size);
  if (!sizeInfo || sizeInfo.available === false || Number(sizeInfo.stock) === 0)
    return toast("That size is out of stock");
  const item = cart.find((x) => x._id === id && (x.size || "") === size);
  if (item) {
    if (typeof sizeInfo.stock === "number" && item.quantity >= sizeInfo.stock)
      return toast("No more stock available for this size");
    item.quantity++;
  } else cart.push({ ...p, size, quantity: 1 });
  renderCart();
  toast("Added to cart: " + p.name + " (" + size + ")");
}
function changeQty(id, delta, size) {
  const item = cart.find((x) => x._id === id && (x.size || "") === (size || ""));
  if (!item) return;
  item.quantity += delta;
  if (item.quantity <= 0)
    cart = cart.filter((x) => !(x._id === id && (x.size || "") === (size || "")));
  renderCart();
}
function openCart(open) {
  $("cartDrawer").classList.toggle("open", open);
  $("drawerOverlay").classList.toggle("open", open);
}
// Orders require an account. Send guests to login with a same-site
// return path; cart=open reopens the drawer after they sign in, and
// the existing guest-cart merge keeps their items.
function checkoutReturnPath() {
  const url = new URL(location.href);
  url.searchParams.set("cart", "open");
  return url.pathname + url.search + url.hash;
}
function redirectToLoginForCheckout() {
  const message = "Please log in to place your order";
  try { sessionStorage.setItem("atelier-toast", message); } catch {}
  toast(message);
  location.href = "/login?next=" + encodeURIComponent(checkoutReturnPath());
}
async function requireLoginForCheckout() {
  try {
    const res = await fetch("/api/auth/me", {
      headers: { Accept: "application/json" },
    });
    if (res.ok) {
      currentUser = await res.json();
      return true;
    }
    if (res.status === 401) {
      currentUser = null;
      redirectToLoginForCheckout();
      return false;
    }
  } catch {}
  toast("Could not verify your login. Please try again.");
  return false;
}
// Returning from login after a checkout redirect: reopen the cart.
if (new URLSearchParams(location.search).get("cart") === "open" && $("cartDrawer")) {
  setTimeout(() => openCart(true), 0);
  try {
    const url = new URL(location.href);
    url.searchParams.delete("cart");
    history.replaceState(null, "", url.pathname + url.search + url.hash);
  } catch {}
}
if($("cartBtn")){document.body.appendChild($("cartBtn"));$("cartBtn").onclick = () => openCart(true);}
if($("closeCart"))$("closeCart").onclick = () => openCart(false);
if($("drawerOverlay"))$("drawerOverlay").onclick = () => openCart(false);

if($("checkoutBtn"))$("checkoutBtn").onclick = async () => {
  if (!cart.length) return toast("Your cart is empty");
  if (cart.some((i) => !i.size)) return toast("Choose a size for every item");
  if (!(await requireLoginForCheckout())) return;
  const delivery = {
    name: $("deliveryName").value.trim(),
    phone: $("deliveryPhone").value.trim(),
    phone2: $("deliveryPhone2") ? $("deliveryPhone2").value.trim() : "",
    address: $("deliveryAddress").value.trim(),
    city: $("deliveryCity").value,
    notes: $("deliveryNotes").value.trim(),
  };
  for (const id of ["deliveryName", "deliveryPhone", "deliveryAddress", "deliveryCity"]) {
    const field = $(id);
    if (!field.checkValidity()) {
      field.reportValidity();
      field.focus();
      return toast("Please fill in all required delivery details");
    }
  }
  const paymentSelect = document.getElementById("paymentMethod");
  if (!paymentSelect || !["Cash on delivery", "InstaPay", "Vodafone Cash"].includes(paymentSelect.value))
    return toast("Choose a payment method");
  // One idempotency key per checkout attempt, kept across retries so a
  // lost response resumes the same order instead of ordering twice.
  let checkoutKey = sessionStorage.getItem("checkoutKey");
  if (!checkoutKey) {
    checkoutKey = (crypto.randomUUID ? crypto.randomUUID()
      : "ck-" + Date.now() + "-" + Math.random().toString(36).slice(2));
    sessionStorage.setItem("checkoutKey", checkoutKey);
  }
  const res = await fetch("/api/orders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      items: cart.map((i) => ({ productId: i._id, quantity: i.quantity, size: i.size || "" })),
      paymentMethod: paymentSelect.value,
      delivery,
      checkoutKey,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) return redirectToLoginForCheckout();
  if (!res.ok) return toast(data.error);
  sessionStorage.removeItem("checkoutKey");
  cart = [];
  // Clear delivery details after the order is placed
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith("atelier-delivery"))
      .forEach((k) => localStorage.removeItem(k));
  } catch {}
  for (const id of ["deliveryName","deliveryPhone","deliveryPhone2","deliveryAddress","deliveryNotes"])
    if ($(id)) $(id).value = "";
  renderCart();
  openCart(false);
  toast("Order #" + String(data._id).slice(-6).toUpperCase() + " placed — " + fmt(data.total) + " · " + (data.paymentMethod||"Cash on delivery")); sessionStorage.setItem("lastOrder", JSON.stringify({id:String(data._id), total:data.total, paymentMethod:(data.paymentMethod||"Cash on delivery")})); sessionStorage.setItem("pendingRating", "1"); setTimeout(()=>location.href=(location.pathname.includes("/admin/")?"../payment.html":"payment.html"),700);
  refresh();
};

// ---------- Account link + delivery form (injected, all pages) ----------
(function setupAccount() {
  const cartBtn = $("cartBtn");
  // Cart stays in the header (mockup layout), next to search/account.
  if (cartBtn && !$("accountLink")) {
    const a = document.createElement("a");
    a.id = "accountLink";
    a.className = "account-link";
    a.href = "/login";
    a.textContent = "Log in";
    (document.querySelector(".nav-actions") || document.querySelector(".page-menu"))?.prepend(a);
  }
  const drawer = $("cartDrawer");
  if (drawer && $("checkoutBtn") && !$("deliveryForm")) {
    const form = document.createElement("div");
    form.id = "deliveryForm";
    form.className = "delivery-form";
    form.innerHTML = `
      <h3>Delivery details</h3>
      <input id="deliveryName" placeholder="Full name *" autocomplete="name" required />
      <input id="deliveryPhone" placeholder="Phone number *" autocomplete="tel" required pattern="[0-9+ ]{10,15}" title="Enter a valid phone number" />
      <input id="deliveryPhone2" placeholder="Second phone (optional)" autocomplete="tel" pattern="[0-9+ ]{10,15}" title="Enter a valid phone number" />
      <input id="deliveryAddress" placeholder="Address (street, building, apartment) *" autocomplete="street-address" required />
      <select id="deliveryCity" required><option>Cairo</option><option>Giza</option><option>Qalyubia</option><option>Alexandria</option><option>Beheira</option><option>Dakahlia</option><option>Damietta</option><option>Gharbia</option><option>Kafr El Sheikh</option><option>Monufia</option><option>Sharqia</option><option>Ismailia</option><option>Port Said</option><option>Suez</option><option>Faiyum</option><option>Beni Suef</option><option>Minya</option><option>Asyut</option><option>Sohag</option><option>Qena</option><option>Luxor</option><option>Aswan</option><option>Red Sea</option><option>North Sinai</option><option>South Sinai</option><option>Matrouh</option><option>New Valley</option></select>
      <input id="deliveryNotes" placeholder="Notes (optional)" />
      <label style="display:block;font-weight:700;color:#b4552d;margin:10px 0">Payment method
        <select id="paymentMethod" style="width:100%;padding:11px;border:1px solid #e4d8c4;border-radius:10px;margin-top:6px">
          <option value="Cash on delivery">Cash on delivery</option>
          <option value="InstaPay">InstaPay</option>
          <option value="Vodafone Cash">Vodafone Cash</option>
        </select>
        <span id="paymentHint" style="display:block;font-weight:400;color:#6f6152;margin-top:8px"></span>
      </label>
      <div class="cart-line"><span>Subtotal</span><strong id="cartSubtotal">0 EGP</strong></div>
      <div class="cart-line"><span>Shipping</span><strong id="cartShipping">0 EGP</strong></div>
      <p class="muted ship-note">Free shipping on orders over 5,000 EGP.</p>`;
    const total = drawer.querySelector(".cart-total");
    drawer.insertBefore(form, total);
    const paySelect = $("paymentMethod"), payHint = $("paymentHint");
    const updatePayHint = () => {
      payHint.textContent = paySelect.value === "Cash on delivery"
        ? "Pay in cash when your order arrives. Delivery 2-5 days across Egypt."
        : "Send the total to " + paySelect.value + " 01024890864 after placing the order, then send the receipt on WhatsApp. Your payment choice is saved with the order.";
    };
    paySelect.addEventListener("change", updatePayHint);
    updatePayHint();
    $("deliveryCity").addEventListener("change", renderCart);
    try { localStorage.removeItem("atelier-delivery"); } catch {}
    // Keep delivery details across refresh and drawer close/open
    const ids = ["deliveryName","deliveryPhone","deliveryPhone2","deliveryAddress","deliveryCity","deliveryNotes"];
    try {
      const saved = JSON.parse(localStorage.getItem(window.__deliveryKey || "atelier-delivery-guest") || "{}");
      for (const id of ids) if (saved[id]) $(id).value = saved[id];
    } catch {}
    for (const id of ids)
      $(id).addEventListener("input", () => {
        const data = {};
        for (const i of ids) data[i] = $(i).value;
        try { localStorage.setItem(window.__deliveryKey || "atelier-delivery-guest", JSON.stringify(data)); } catch {}
      });
  }
  // Auth display without a LOG IN flash: CSS keeps the static login
  // pill as a neutral same-size placeholder until auth is known. A
  // display-only cache (full name + avatar, never a token/id) lets a
  // signed-in header render instantly on refresh; /api/auth/me then
  // verifies it and corrects or clears it.
  const AUTH_DISPLAY_KEY = "atelier-auth-display-v2";
  const clearAuthDisplay = () => {
    try { localStorage.removeItem(AUTH_DISPLAY_KEY); localStorage.removeItem("atelier-auth-display-v1"); localStorage.removeItem("atelier-auth-display"); } catch {}
  };
  const readAuthDisplay = () => {
    try {
      const cached = JSON.parse(localStorage.getItem(AUTH_DISPLAY_KEY) || "null");
      if (!cached || typeof cached.name !== "string" || !cached.name.trim()) return null;
      return {
        name: cached.name.trim().slice(0, 80),
        avatar: typeof cached.avatar === "string" && cached.avatar.length <= 100000
          ? cached.avatar : "",
      };
    } catch { return null; }
  };
  const cacheAuthDisplay = (user) => {
    try {
      localStorage.setItem(AUTH_DISPLAY_KEY, JSON.stringify({
        name: String(user.name || "").trim().slice(0, 80),
        avatar: typeof user.avatar === "string" && user.avatar.length <= 100000
          ? user.avatar : "",
      }));
    } catch {}
  };
  const renderLoggedInHeader = (display) => {
    const firstName = String(display.name || "").trim().split(/\s+/)[0] || "Account";
    let av = $("avatarCircle");
    if (!av) {
      av = document.createElement("a");
      av.id = "avatarCircle";
      av.href = "/account.html";
      av.title = "My profile";
      av.style.cssText = "width:36px;height:36px;border-radius:50%;background:#b4552d;color:#fff;display:grid;place-items:center;font-weight:700;font-size:14px;overflow:hidden;flex:none;text-decoration:none";
      const actions = document.querySelector(".nav-actions");
      const link = $("accountLink");
      if (link) link.before(av);
      else if (actions) actions.prepend(av);
    }
    av.innerHTML = display.avatar
      ? `<img src="${esc(display.avatar)}" alt="" style="width:100%;height:100%;object-fit:cover">`
      : esc(firstName[0].toUpperCase());
    let nameLink = document.querySelector(".account-name");
    if (!nameLink) {
      nameLink = document.createElement("a");
      nameLink.href = "/account.html";
      nameLink.className = "account-name";
      av.after(nameLink);
    }
    nameLink.textContent = display.name;
    $("accountLink")?.remove();
    if (!$("logoutLink")) {
      const out = document.createElement("a");
      out.id = "logoutLink";
      out.className = "account-link";
      out.href = "#";
      out.textContent = "Log out";
      out.onclick = async (e) => {
        e.preventDefault();
        clearAuthDisplay();
        await fetch("/api/auth/logout", { method: "POST" });
        try {
          Object.keys(localStorage)
            .filter((k) => k.startsWith("atelier-delivery"))
            .forEach((k) => localStorage.removeItem(k));
        } catch {}
        try { sessionStorage.setItem("atelier-toast", "Logged out"); } catch {}
        location.href = imgPrefix + "index.html";
      };
      (document.querySelector(".nav-actions") || document.querySelector(".page-menu"))?.appendChild(out);
    }
    document.documentElement.classList.add("auth-ready");
  };
  const renderLoggedOutHeader = () => {
    $("avatarCircle")?.remove();
    document.querySelector(".account-name")?.remove();
    // Account page has a static logout link in the menu; hide it for
    // guests instead of removing page markup.
    const logout = $("logoutLink");
    if (logout) {
      if (logout.closest(".nav-actions")) logout.remove();
      else logout.style.display = "none";
    }
    if (!$("accountLink")) {
      const a = document.createElement("a");
      a.id = "accountLink";
      a.className = "account-link";
      a.href = "/login";
      a.textContent = "Log in";
      (document.querySelector(".nav-actions") || document.querySelector(".page-menu"))?.prepend(a);
    } else {
      $("accountLink").textContent = "Log in";
    }
    document.documentElement.classList.add("auth-ready");
  };
  // Any logout control (including account.html's static one) clears
  // the display cache before navigation, so the next page cannot
  // briefly resurrect the signed-in header.
  document.addEventListener("click", (e) => {
    if (e.target.closest?.("#logoutLink")) clearAuthDisplay();
  });

  if (!location.pathname.startsWith("/admin")) {
    const cachedDisplay = readAuthDisplay();
    if (cachedDisplay) renderLoggedInHeader(cachedDisplay);

    const authController = typeof AbortController !== "undefined"
      ? new AbortController() : null;
    const authTimeout = authController
      ? setTimeout(() => authController.abort(), 3500) : null;
    fetch("/api/auth/me", authController ? { signal: authController.signal } : undefined)
      .then((r) => (r.ok ? r.json() : null))
      .then((user) => {
        currentUser = user;
        if (user) {
          cacheAuthDisplay(user);
          renderLoggedInHeader(user);
        } else {
          clearAuthDisplay();
          renderLoggedOutHeader();
        }
        if (!user) {
          for (const id of ["deliveryName","deliveryPhone","deliveryPhone2","deliveryAddress","deliveryNotes"])
            if ($(id)) $(id).value = "";
        }
        if (user) {
          window.__deliveryKey = "atelier-delivery-" + user.id;
          try {
            const saved = JSON.parse(localStorage.getItem(window.__deliveryKey) || "{}");
            for (const id of ["deliveryName","deliveryPhone","deliveryPhone2","deliveryAddress","deliveryCity","deliveryNotes"])
              if (saved[id] && $(id)) $(id).value = saved[id];
          } catch {}
          cartKey = "atelier-cart-" + user.id;
          const own = readCart(cartKey);
          // Merge the guest cart into the account cart so nothing is lost
          for (const item of cart) {
            const existing = own.find((x) => x._id === item._id && (x.size || "") === (item.size || ""));
            if (existing) existing.quantity += item.quantity;
            else own.push(item);
          }
          cart = own;
          try {
            localStorage.removeItem("atelier-cart-guest");
          } catch {}
          renderCart();
        }
      })
      .catch(() => {
        // Network/timeout: keep a cached signed-in header if we have
        // one; otherwise reveal LOG IN rather than a stuck placeholder.
        if (!cachedDisplay) renderLoggedOutHeader();
        else document.documentElement.classList.add("auth-ready");
      })
      .finally(() => { if (authTimeout) clearTimeout(authTimeout); });
  }
})();

// ---------- Seed ----------
// Sample-stock button belongs to the admin dashboard only
if ($("seedBtn") && !location.pathname.startsWith("/admin")) $("seedBtn").remove();
if ($("seedBtn"))
  $("seedBtn").onclick = async () => {
    const res = await fetch("/api/seed", { method: "POST" });
    const data = await res.json();
    toast(res.status === 201 ? "Sample stock added" : data.message);
    refresh();
  };

if ($("chips")) renderChips();
renderCart();
if ($("productForm")) updatePreview();
if ($("productsGrid") && $("search") && $("sort")) refresh();

if ($("imageFile"))
  $("imageFile").addEventListener("change", () => {
    const f = $("imageFile").files[0];
    if (!f) return;
    if (f.size > 2.8 * 1024 * 1024) return toast("Image is too large. Please choose an image under 2.8 MB.");
    const r = new FileReader();
    r.onload = () => {
      $("image").value = r.result;
      updatePreview();
    };
    r.readAsDataURL(f);
  });
// custom sort dropdown
(function () {
  const sel = document.getElementById("sort");
  if (!sel || sel.style.display === "none") return;
  const wrap = document.createElement("div");
  wrap.className = "sort-wrap";
  sel.parentNode.insertBefore(wrap, sel);
  wrap.appendChild(sel);
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "sort-btn";
  btn.innerHTML = `<span>${sel.options[sel.selectedIndex].text}</span><span class="chev">▾</span>`;
  wrap.appendChild(btn);
  const menu = document.createElement("div");
  menu.className = "sort-menu";
  wrap.appendChild(menu);
  [...sel.options].forEach((o) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sort-item" + (o.value === sel.value ? " active" : "");
    b.textContent = o.text;
    b.onclick = () => {
      sel.value = o.value;
      btn.querySelector("span").textContent = o.text;
      menu
        .querySelectorAll(".sort-item")
        .forEach((x) => x.classList.toggle("active", x === b));
      wrap.classList.remove("open");
      sel.dispatchEvent(new Event("change"));
    };
    menu.appendChild(b);
  });
  btn.onclick = (e) => {
    e.stopPropagation();
    wrap.classList.toggle("open");
  };
  document.addEventListener("click", () => wrap.classList.remove("open"));
})();

// One-time toast carried across the login redirect
try {
  const msg = sessionStorage.getItem("atelier-toast");
  if (msg) { sessionStorage.removeItem("atelier-toast"); setTimeout(() => toast(msg), 400); }
} catch {}

// Admin pages: Orders link + admin Log out, no customer Log in
if (location.pathname.startsWith("/admin")) {
  const acc = document.getElementById("accountLink");
  if (acc) acc.remove();
  const out0 = document.getElementById("logoutLink");
  if (out0) out0.remove();
  const menu = document.querySelector(".page-menu");
  if (menu && !menu.querySelector('a[href="/admin/orders.html"]')) {
    const a = document.createElement("a");
    a.href = "/admin/orders.html";
    a.textContent = "Orders";
    menu.prepend(a);
  }
}

// ---------- Custom dropdowns (site design, every select) ----------
function enhanceSelect(sel) {
  if (sel.classList.contains("enhanced") || sel.id === "sort") return;
  sel.classList.add("enhanced");
  sel.addEventListener("change",()=>{const b=sel.parentNode?.querySelector(".custom-select-btn"); if(b) b.textContent=sel.options[sel.selectedIndex]?.textContent||"Choose";});
  const wrap = document.createElement("div");
  wrap.className = "custom-select";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "custom-select-btn";
  const menu = document.createElement("div");
  menu.className = "custom-select-menu";
  const sync = () => {
    btn.textContent = sel.options[sel.selectedIndex]?.textContent || "Choose";
    menu.innerHTML = "";
    [...sel.options].forEach((opt) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "custom-select-option" + (opt.selected ? " active" : "");
      b.textContent = opt.textContent;
      b.onclick = () => {
        sel.value = opt.value;
        sel.dispatchEvent(new Event("change", { bubbles: true }));
        sel.dispatchEvent(new Event("input", { bubbles: true }));
        wrap.classList.remove("open");
        sync();
      };
      menu.appendChild(b);
    });
  };
  btn.onclick = (e) => {
    e.stopPropagation();
    document.querySelectorAll(".custom-select.open").forEach((w) => {
      if (w !== wrap) w.classList.remove("open");
    });
    wrap.classList.toggle("open");
  };
  sel.after(wrap);
  wrap.append(btn, menu);
  sel.addEventListener("change", sync);
  sync();
}
function enhanceSelects() {
  document.querySelectorAll("select").forEach(enhanceSelect);
}
enhanceSelects();
new MutationObserver(enhanceSelects).observe(document.body, { childList: true, subtree: true });
document.addEventListener("click", () =>
  document.querySelectorAll(".custom-select.open").forEach((w) => w.classList.remove("open")),
);

if (location.pathname.startsWith("/admin")) {
  const menu = document.querySelector(".page-menu") || document.querySelector(".nav-actions");
  if (menu && !document.getElementById("adminLogout")) {
    const a = document.createElement("a");
    a.id = "adminLogout";
    a.href = "#";
    a.textContent = "Log out";
    a.onclick = async (e) => {
      e.preventDefault();
      await fetch("/admin/logout", { method: "POST" });
      location.href = "/admin/login";
    };
    menu.appendChild(a);
  }
}

// Back arrow removed at owner request

// Rating card after confirming an order + average badge at the top
function showRatingCard() {
  const overlay = document.createElement("div");
  overlay.style.cssText = "position:fixed;inset:0;background:rgba(24,16,10,.55);z-index:200;display:grid;place-items:center;padding:20px";
  overlay.innerHTML = `
    <div style="background:#fffaf2;border-radius:20px;padding:32px;max-width:420px;width:100%;text-align:center;box-shadow:0 30px 70px rgba(0,0,0,.35)">
      <h2 style="font-family:Fraunces,Georgia,serif;margin:0 0 8px">Order confirmed</h2>
      <p style="color:#6f6152;margin:0 0 18px">How was your shopping experience?</p>
      <div id="ratingStars" style="font-size:38px;letter-spacing:6px;cursor:pointer;color:#d8cbb8">
        ${[1,2,3,4,5].map((n)=>`<span data-star="${n}" style="position:relative;display:inline-block">★<span data-half="${n}" style="position:absolute;left:0;top:0;width:50%;overflow:hidden;color:inherit">★</span></span>`).join("")}
      </div>
      <div id="ratingValue" style="font-weight:700;color:#b4552d;min-height:22px"></div>
      <input id="ratingComment" placeholder="Comment (optional)" style="width:100%;box-sizing:border-box;margin:18px 0;padding:12px;border:1px solid #d8cbb8;border-radius:10px;font:inherit" />
      <button id="ratingSubmit" style="width:100%;padding:13px;border:0;border-radius:10px;background:#b4552d;color:#fff;font:inherit;font-weight:700;cursor:pointer">Submit rating</button>
      <button id="ratingSkip" style="margin-top:10px;border:0;background:none;color:#7d7466;cursor:pointer;font:inherit">Skip</button>
    </div>`;
  document.body.appendChild(overlay);
  let stars = 0;
  const paintStars = () => {
    overlay.querySelectorAll("[data-star]").forEach((s) => {
      const n = Number(s.dataset.star);
      s.style.color = n <= Math.floor(stars) ? "#e8a33d" : "#d8cbb8";
      const half = s.querySelector("[data-half]");
      if (half) half.style.color = stars >= n - 0.5 ? "#e8a33d" : "#d8cbb8";
    });
    overlay.querySelector("#ratingValue").textContent = stars ? stars + " / 5" : "";
  };
  overlay.querySelectorAll("[data-star]").forEach((el) => {
    el.onclick = (e) => {
      const rect = el.getBoundingClientRect();
      const leftHalf = e.clientX - rect.left < rect.width / 2;
      stars = Number(el.dataset.star) - (leftHalf ? 0.5 : 0);
      paintStars();
    };
  });
  overlay.querySelector("#ratingSkip").onclick = () => overlay.remove();
  overlay.querySelector("#ratingSubmit").onclick = async () => {
    if (!stars) return toast("Choose a star rating first");
    const res = await fetch("/api/site-rating", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stars, comment: overlay.querySelector("#ratingComment").value }),
    });
    overlay.remove();
    toast(res.ok ? "Thanks for your rating" : "Could not save rating");
    loadSiteRating();
  };
}
async function loadSiteRating() {
  try {
    const r = await (await fetch("/api/site-rating")).json();
    if (!r.count) return;
    let badge = document.getElementById("siteRatingBadge");
    if (!badge) {
      badge = document.createElement("span");
      badge.id = "siteRatingBadge";
      badge.style.cssText = "font-size:13px;font-weight:600;color:#b4552d;white-space:nowrap;margin-left:18px;align-self:center;order:1";
      document.querySelector(".brand")?.after(badge);
    }
    badge.textContent = "★ " + r.average + " (" + r.count + ")";
  } catch {}
}
loadSiteRating();
if (location.pathname.endsWith("/payment.html") && sessionStorage.getItem("pendingRating")) {
  sessionStorage.removeItem("pendingRating");
  showRatingCard();
}

// Footer support links + real phone on every page
document.querySelectorAll('a[href^="mailto:support@"]').forEach((a) => { a.href = "mailto:support@elliotstore.com"; a.textContent = "support@elliotstore.com"; });
document.querySelectorAll('a[href^="tel:"]').forEach((a) => { a.href = "tel:+201024890864"; a.textContent = "01024890864"; });
const footerInner = document.querySelector(".footer-inner, footer");
if (footerInner && !footerInner.querySelector('a[href="support.html"]')) {
  const sup = document.createElement("a");
  sup.href = location.pathname.includes("/admin/") ? "../support.html" : "support.html";
  sup.textContent = "Support";
  footerInner.appendChild(sup);
}

// Footer About links -> real pages
const FOOTER_PAGES = { "Our story": "about.html", "Quality & fabrics": "quality.html", "Size guide": "size-guide.html", "Careers": "careers.html" };
document.querySelectorAll("footer a").forEach((a) => {
  const page = FOOTER_PAGES[a.textContent.trim()];
  if (page) a.href = (location.pathname.includes("/admin/") ? "../" : "") + page;
});





document.querySelectorAll('a[href^="tel:"]').forEach((a) => { a.href = "https://wa.me/201024890864"; a.target = "_blank"; a.rel = "noopener"; });

// Review fixes
document.querySelectorAll("footer *").forEach((el) => {
  if (el.children.length === 0 && el.textContent.includes("daysReturns")) el.textContent = el.textContent.replace("daysReturns", "days · Returns");
});
const drawer = document.querySelector(".cart-drawer, #cartDrawer");
if (drawer && !document.getElementById("paymentMethod")) {
  const cod = document.createElement("p"); cod.id = "codNote";
  cod.innerHTML = 'Payment method <select id="paymentMethod" style="width:100%;padding:11px;border:1px solid #e4d8c4;border-radius:10px;margin-top:6px"><option value="Cash on delivery">Cash on delivery</option><option value="InstaPay">InstaPay</option><option value="Vodafone Cash">Vodafone Cash</option></select><span id="paymentHint" style="display:block;font-weight:400;color:#6f6152;margin-top:8px">Pay in cash when your order arrives. Delivery 2-5 days across Egypt.</span>';
  cod.style.cssText = "font-weight:700;color:#b4552d;margin:10px 0";
  const placeOrderBtn = document.getElementById("checkoutBtn");
  if (placeOrderBtn) drawer.insertBefore(cod, placeOrderBtn);
  else drawer.appendChild(cod);
  const paymentSelect = document.getElementById("paymentMethod");
  const paymentHint = document.getElementById("paymentHint");
  const updatePaymentHint = () => {
    paymentHint.textContent = paymentSelect.value === "Cash on delivery"
      ? "Pay in cash when your order arrives. Shipping fee is shown above by governorate before you pay. Free over 5,000 EGP."
      : "Send the total to " + paymentSelect.value + " 01024890864 after placing the order, then send the receipt on WhatsApp. Your payment choice is saved with the order.";
  };
  paymentSelect.addEventListener("change", updatePaymentHint);
  updatePaymentHint();
}

if (!document.querySelector('meta[name="description"]')) {
  const m=document.createElement("meta"); m.name="description";
  m.content="ELLIOT STORE — men's clothing, suits, casual, sports, bags and accessories delivered across Egypt.";
  document.head.appendChild(m);
  const og=document.createElement("meta"); og.setAttribute("property","og:title"); og.content=document.title; document.head.appendChild(og);
}

const drawerEl = document.querySelector(".cart-drawer, #cartDrawer");
if (drawerEl && !document.getElementById("clearCartBtn")) {
  const b = document.createElement("button");
  b.id = "clearCartBtn"; b.textContent = "Clear cart";
  b.style.cssText = "width:100%;padding:12px;border:1px solid #d8cbb8;border-radius:12px;background:#fffaf2;font-weight:700;cursor:pointer;margin-top:10px";
  b.onclick = () => {
    cart = [];
    try { Object.keys(localStorage).filter(k=>k.startsWith("atelier-cart")).forEach(k=>localStorage.removeItem(k)); } catch {}
    if (typeof renderCart === "function") renderCart();
    toast("Cart cleared");
  };
  drawerEl.appendChild(b);
}


// Escape closes cart; checkout button after totals/payment; hamburger; pagination
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&typeof openCart==="function")openCart(false);});
const drawer2=document.getElementById("cartDrawer"), coBtn=document.getElementById("checkoutBtn");
if(drawer2&&coBtn) drawer2.appendChild(coBtn);
const menu=document.querySelector(".page-menu");
if(menu&&!document.getElementById("hamburger")){const h=document.createElement("button");h.id="hamburger";h.textContent="☰";h.setAttribute("aria-label","Menu");h.style.cssText="display:none;background:none;border:0;font-size:24px;cursor:pointer;padding:8px";menu.parentNode.insertBefore(h,menu);h.onclick=()=>menu.classList.toggle("open");
const st=document.createElement("style");st.textContent="@media(max-width:768px){#hamburger{display:block!important}.page-menu{display:none!important}.page-menu.open{display:flex!important;flex-direction:column;position:absolute;top:var(--header-h,72px);left:0;right:0;background:#fffaf2;padding:16px;z-index:50}}";document.head.appendChild(st);}
let shownCount=24;
function paginate(){const cards=[...document.querySelectorAll(".product")];if(cards.length<=24)return;cards.forEach((c,i)=>c.style.display=i<shownCount?"":"none");
let btn=document.getElementById("loadMore");if(!btn){btn=document.createElement("button");btn.id="loadMore";btn.textContent="Load more";btn.style.cssText="display:block;margin:24px auto;padding:13px 30px;border-radius:12px;border:1px solid #d8cbb8;background:#fffaf2;font-weight:700;cursor:pointer";btn.onclick=()=>{shownCount+=24;paginate();};document.querySelector("main")?.appendChild(btn);}
btn.style.display=shownCount>=cards.length?"none":"block";}
setTimeout(paginate,800);
const og=document.createElement("meta");og.setAttribute("property","og:image");og.content=location.origin+"/images/hero-home.jpg";document.head.appendChild(og);
// Price filter
let sortEl=document.getElementById("sort");
if(sortEl && !document.getElementById("productsGrid")) sortEl=null;
if(sortEl&&!document.getElementById("priceFilter")){const f=document.createElement("select");f.id="priceFilter";
f.innerHTML='<option value="">All prices</option><option value="1000">Under 1,000 EGP</option><option value="3000">Under 3,000 EGP</option><option value="999999">3,000+ EGP</option>';
f.onchange=()=>{document.querySelectorAll(".product").forEach(c=>{const m=c.textContent.replace(/,/g,"").match(/(\d+)\s*EGP/);const price=m?+m[1]:0;
c.style.display=!f.value||(f.value==="999999"?price>=3000:price<=+f.value)?"":"none";});};
sortEl.parentNode.insertBefore(f,sortEl.nextSibling);}


