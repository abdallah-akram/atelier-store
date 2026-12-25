process.env.SESSION_SECRET = process.env.SESSION_SECRET || "local-test-only";
const test = require("node:test");
const assert = require("node:assert/strict");
const { helpers } = require("../backend");

test("legacy stock distributes across suggested sizes preserving total", () => {
  const sizes = helpers.normalizeSizes(null, 11, "Shirts", "Oxford Shirt");
  assert.deepEqual(sizes.map((x) => x.label), ["S", "M", "L", "XL", "XXL"]);
  assert.equal(helpers.totalStock({ sizes }), 11);
});

test("one-size and shoe/trouser suggestions", () => {
  assert.deepEqual(helpers.suggestedSizeLabels("Bags", "Weekend Bag"), ["One size"]);
  assert.deepEqual(helpers.suggestedSizeLabels("Shoes", "Running Shoes"), ["40", "41", "42", "43", "44", "45"]);
  assert.deepEqual(helpers.suggestedSizeLabels("Trousers", "Jeans"), ["30", "32", "34", "36", "38"]);
  assert.deepEqual(helpers.suggestedSizeLabels("Jackets", "Wool Belted Coat"), ["S", "M", "L", "XL", "XXL"]);
});

test("invalid size labels and stock are rejected", () => {
  assert.throws(() => helpers.normalizeSizes([{ label: "<script>", stock: 1 }], 0, "Shirts", "Shirt"));
  assert.throws(() => helpers.normalizeSizes([{ label: "M", stock: -1 }], 0, "Shirts", "Shirt"));
  assert.throws(() => helpers.normalizeSizes([{ label: "M", stock: 1 }, { label: "M", stock: 2 }], 0, "Shirts", "Shirt"));
});

test("public product hides exact stock but keeps per-size availability", () => {
  const p = helpers.publicProduct({
    name: "Shirt", category: "Shirts", stock: 3,
    sizes: [{ label: "S", stock: 0 }, { label: "M", stock: 3 }],
  }, false);
  assert.equal("stock" in p, false);
  assert.deepEqual(p.sizes, [
    { label: "S", available: false },
    { label: "M", available: true },
  ]);
  assert.equal(p.inStock, true);
  assert.equal(p.lowStock, true);
});

test("product fields sanitise text and derive total from sizes", () => {
  const data = helpers.productFields({
    name: "<b>Shirt</b>", category: "Shirts", price: 100,
    sizes: [{ label: "M", stock: 2 }, { label: "L", stock: 3 }],
  });
  assert.equal(data.name, "bShirt/b");
  assert.equal(data.stock, 5);
});

test("payment methods and order transitions are the agreed set", () => {
  assert.deepEqual(helpers.PAYMENT_METHODS, ["Cash on delivery", "InstaPay", "Vodafone Cash"]);
  assert.deepEqual(helpers.ORDER_TRANSITIONS.pending, ["preparing", "shipped", "cancelled"]);
  assert.deepEqual(helpers.ORDER_TRANSITIONS.delivered, []);
  assert.deepEqual(helpers.ORDER_TRANSITIONS.cancelled, []);
});

// --- Manus no-go blockers (2026-12-25) ---

test("product create: valid body builds, invalid bodies are rejected", () => {
  const data = helpers.buildNewProduct({
    name: "Oxford Shirt", category: "Shirts", price: 900,
    sizes: [{ label: "M", stock: 2 }, { label: "L", stock: 1 }],
  });
  assert.equal(data.stock, 3);
  assert.deepEqual(data.sizes.map((x) => x.label), ["M", "L"]);
  const fromTotal = helpers.buildNewProduct({
    name: "Weekend Bag", category: "Bags", price: 1200, stock: 4,
  });
  assert.deepEqual(fromTotal.sizes, [{ label: "One size", stock: 4 }]);
  assert.throws(() => helpers.buildNewProduct({ category: "Shirts", price: 1 }));
  assert.throws(() => helpers.buildNewProduct({ name: "Shirt", price: 1 }));
  assert.throws(() => helpers.buildNewProduct({ name: "Shirt", category: "Shirts" }));
  assert.throws(() => helpers.buildNewProduct({ name: "Shirt", category: "Nope", price: 1 }));
  assert.throws(() => helpers.buildNewProduct({ name: "Shirt", category: "Shirts", price: -5 }));
});

test("size labels are validated against the product category", () => {
  assert.throws(() => helpers.normalizeSizes([{ label: "42", stock: 1 }], 0, "Shirts", "Oxford Shirt"));
  assert.throws(() => helpers.normalizeSizes([{ label: "M", stock: 1 }], 0, "Shoes", "Running Shoes"));
  assert.throws(() => helpers.normalizeSizes([{ label: "M", stock: 1 }], 0, "Bags", "Weekend Bag"));
  assert.deepEqual(
    helpers.normalizeSizes([{ label: "42", stock: 1 }], 0, "Shoes", "Running Shoes"),
    [{ label: "42", stock: 1 }]);
  // Section categories infer the family from the product name
  assert.deepEqual(helpers.suggestedSizeLabels("Formal", "Silk Tie"), ["One size"]);
  assert.deepEqual(helpers.suggestedSizeLabels("Sports", "Running Shoes"),
    ["40", "41", "42", "43", "44", "45"]);
});

test("bare stock total cannot clobber per-size stock on update", () => {
  const existing = { category: "Shirts", name: "Oxford Shirt",
    sizes: [{ label: "M", stock: 2 }], stock: 2 };
  const ignored = helpers.productFields({ stock: 99 }, existing);
  assert.equal(ignored.sizes, undefined);
  assert.equal(ignored.stock, undefined);
  const edited = helpers.productFields(
    { stock: 99, sizes: [{ label: "M", stock: 5 }] }, existing);
  assert.equal(edited.stock, 5); // derived from sizes, not the sent total
});

test("checkout parsing merges lines and validates size + payment", () => {
  const lines = helpers.parseCheckoutItems([
    { productId: "p1", size: "M", quantity: 1 },
    { productId: "p1", size: "M", quantity: 2 },
    { productId: "p1", size: "L", quantity: 1 },
  ]);
  assert.deepEqual(lines, [
    { productId: "p1", size: "M", quantity: 3 },
    { productId: "p1", size: "L", quantity: 1 },
  ]);
  assert.throws(() => helpers.parseCheckoutItems([{ productId: "p1", quantity: 1 }]));
  assert.throws(() => helpers.parseCheckoutItems([{ productId: "p1", size: "M", quantity: 0 }]));
  assert.throws(() => helpers.parseCheckoutItems([]));
  assert.equal(helpers.validatePaymentMethod("InstaPay"), "InstaPay");
  assert.equal(helpers.validatePaymentMethod("Vodafone Cash"), "Vodafone Cash");
  assert.equal(helpers.validatePaymentMethod(undefined), "Cash on delivery");
  assert.throws(() => helpers.validatePaymentMethod("Fawry"));
  assert.throws(() => helpers.validatePaymentMethod("Card"));
});

test("pagination is bounded", () => {
  assert.deepEqual(helpers.parsePagination({ page: -3, limit: 99999 }),
    { page: 1, limit: 100, skip: 0 });
  assert.deepEqual(helpers.parsePagination({ page: "abc", limit: "x" }),
    { page: 1, limit: 20, skip: 0 });
  assert.deepEqual(helpers.parsePagination({ page: 3, limit: 20 }),
    { page: 3, limit: 20, skip: 40 });
  assert.equal(helpers.parsePagination({ page: 999999 }).page, 10000);
});

test("CSV export neutralises formula injection and quotes cells", () => {
  assert.equal(helpers.csvCell("=2+2"), "\"'=2+2\"");
  assert.equal(helpers.csvCell("+cmd"), "\"'+cmd\"");
  assert.equal(helpers.csvCell("-cmd"), "\"'-cmd\"");
  assert.equal(helpers.csvCell("@cmd"), "\"'@cmd\"");
  assert.equal(helpers.csvCell('a"b'), '"a""b"');
  const csv = helpers.buildOrdersCsv([{
    _id: "64b64c2f4f1a2b3c4d5e6f70", createdAt: "2026-12-25T10:00:00Z",
    customer: { name: "=HACK", phone: "0100", city: "Cairo" },
    paymentMethod: "InstaPay", status: "pending",
    items: [{ name: "Shirt", size: "M", quantity: 2, price: 100 }],
    subtotal: 200, shippingFee: 60, total: 260,
  }]);
  assert.match(csv, /"'=HACK"/);
  assert.match(csv, /"InstaPay"/);
  assert.match(csv, /"M","2","100","200"/);
});

// In-memory journal store mirroring the Mongo conditional-claim semantics.
function memoryJournal(initialOps, applyImpl) {
  const store = { ops: initialOps.map((o) => ({ ...o })), applied: [] };
  const adapter = {
    async claim(op) {
      const row = store.ops.find((o) => o.key === op.key);
      if (!row || row.state !== "pending") return false;
      row.state = "applying";
      return true;
    },
    async markDone(op) {
      store.ops.find((o) => o.key === op.key).state = "done";
    },
    async markPending(op) {
      store.ops.find((o) => o.key === op.key).state = "pending";
    },
    async readOps() { return store.ops.map((o) => ({ ...o })); },
    async applyOp(op) {
      await applyImpl(op, store);
      store.applied.push(op.key);
    },
  };
  return { store, adapter };
}

test("stock journal: restore failure leaves pending ops, retry finishes once", async () => {
  const ops = helpers.makeStockOps("restore", [
    { product: "p1", size: "M", quantity: 2 },
    { product: "p2", size: "One size", quantity: 1 },
  ]);
  let failOnce = true;
  const { store, adapter } = memoryJournal(ops, async (op) => {
    if (op.product === "p2" && failOnce) { failOnce = false; throw new Error("db down"); }
  });
  await assert.rejects(() => helpers.runStockOps(ops, adapter), /db down/);
  assert.deepEqual(store.ops.map((o) => o.state), ["done", "pending"]);
  await helpers.runStockOps(store.ops, adapter); // retry resumes
  assert.deepEqual(store.ops.map((o) => o.state), ["done", "done"]);
  assert.equal(store.applied.length, 2); // p1 was not restored twice
});

test("stock journal: concurrent retries apply each op exactly once", async () => {
  const ops = helpers.makeStockOps("deduct", [
    { product: "p1", size: "M", quantity: 1 },
    { product: "p1", size: "L", quantity: 1 },
  ]);
  const { store, adapter } = memoryJournal(ops, async () => {
    await new Promise((r) => setTimeout(r, 5));
  });
  const results = await Promise.allSettled([
    helpers.runStockOps(ops, adapter),
    helpers.runStockOps(ops, adapter),
  ]);
  assert.equal(store.applied.length, 2);
  assert.ok(results.some((r) => r.status === "fulfilled"));
  assert.deepEqual(store.ops.map((o) => o.state), ["done", "done"]);
});

test("order edit plan: deltas, preserved size, compensation shape", async () => {
  const items = [
    { product: "p1", name: "Shirt", price: 100, quantity: 2, size: "M" },
    { product: "p2", name: "Bag", price: 50, quantity: 1, size: "One size" },
  ];
  const plan = helpers.planOrderEdit(items, new Map([["p1|M", 3], ["p2|One size", 0]]));
  assert.deepEqual(plan.newItems, [
    { product: "p1", name: "Shirt", image: undefined, price: 100, quantity: 3, size: "M" },
  ]);
  assert.deepEqual(plan.deducts, [{ product: "p1", size: "M", quantity: 1 }]);
  assert.deepEqual(plan.restores, [{ product: "p2", size: "One size", quantity: 1 }]);
  // Insufficient stock on the deduct: applied restores are compensated
  // by reversing them through the same journal.
  const ops = [...helpers.makeStockOps("deduct", plan.deducts),
               ...helpers.makeStockOps("restore", plan.restores)];
  const { store, adapter } = memoryJournal(ops, async (op) => {
    if (op.kind === "deduct") throw helpers.insufficientStock();
  });
  await assert.rejects(() => helpers.runStockOps(ops, adapter),
    (err) => err.code === "INSUFFICIENT_STOCK");
  assert.deepEqual(store.ops.map((o) => o.state), ["pending", "pending"]);
});

// --- Remaining review fixes (2026-12-25) ---
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("product add/edit checks res.ok and keeps the form on failure", () => {
  const src = read("public/script.js");
  assert.match(src, /if \(!res\.ok\) return toast\(result\.error/);
  assert.match(src, /Could not save the product\. Check your connection/);
  assert.doesNotMatch(src, /await fetch\("\/api\/products", \{\s+method: "POST"/);
});

test("rating card shows on payment page after redirect, not before it", () => {
  const src = read("public/script.js");
  assert.match(src, /sessionStorage\.setItem\("pendingRating", "1"\)/);
  assert.match(src, /endsWith\("\/payment\.html"\) && sessionStorage\.getItem\("pendingRating"\)/);
  assert.match(read("public/payment.html"), /script\.js/);
});

test("upload limit stays under Vercel 4.5 MB with friendly 413", () => {
  const src = read("backend.js");
  assert.match(src, /express\.json\(\{ limit: "4mb" \}\)/);
  assert.match(src, /entity\.too\.large/);
  assert.match(read("public/script.js"), /f\.size > 2\.8 \* 1024 \* 1024/);
});

test("package.json pins Node 22.x LTS", () => {
  assert.equal(JSON.parse(read("package.json")).engines.node, "22.x");
});

// --- Manus journal NO-GO fixes (2026-12-25) ---
test("appliedOps idempotency: crash before markDone, retry moves stock once", async () => {
  const ops = helpers.makeStockOps("deduct", [{ product: "p1", size: "M", quantity: 2 }]);
  const product = { stock: 5, appliedStockOps: [] };
  // Mirrors deductSize: conditional on token absent + enough stock, $inc
  // and $addToSet in one atomic update.
  const applyWithToken = (op) => {
    const token = helpers.stockOpToken("order1", op);
    if (product.appliedStockOps.includes(token)) return; // replay = no-op
    assert.ok(product.stock >= op.quantity);
    product.stock -= op.quantity;
    product.appliedStockOps.push(token);
  };
  let crashOnce = true;
  const store = { ops: ops.map((o) => ({ ...o })) };
  const adapter = {
    async claim(op) {
      const row = store.ops.find((o) => o.key === op.key);
      if (!row || row.state === "done") return false;
      if (row.state === "applying" && crashOnce) return false; // stale reclaim after crash
      row.state = "applying"; return true;
    },
    async markDone(op) {
      if (crashOnce) { crashOnce = false; throw new Error("crash before markDone"); }
      store.ops.find((o) => o.key === op.key).state = "done";
    },
    async markPending() {},
    async readOps() { return store.ops.map((o) => ({ ...o })); },
    async applyOp(op) { applyWithToken(op); },
  };
  await assert.rejects(() => helpers.runStockOps(ops, adapter), /crash before markDone/);
  assert.equal(product.stock, 3); // movement landed
  await helpers.runStockOps(store.ops, adapter); // reclaim + replay
  assert.equal(product.stock, 3); // not deducted twice
  assert.equal(store.ops[0].state, "done");
  const src = read("backend.js");
  // New ops no longer write tokens into the product document.
  assert.doesNotMatch(src, /\$addToSet = \{ appliedStockOps/);
  assert.match(src, /delete p\.appliedStockOps/);
});

test("edit/cancel claim exclusivity: only one claim wins", () => {
  // Mirrors the atomic claim filters: both require noStockClaimInFlight,
  // edit also requires status pending, cancel sets status cancelled.
  const order = { status: "pending", editState: "", checkoutState: "" };
  const noClaim = (o) => !o.editState && !o.checkoutState;
  const claimEdit = (o) => {
    if (o.status !== "pending" || !noClaim(o)) return false;
    o.editState = "applying"; return true;
  };
  const claimCancel = (o) => {
    if (o.status === "cancelled" || !noClaim(o)) return false;
    o.status = "cancelled"; return true;
  };
  assert.equal(claimEdit(order), true);
  assert.equal(claimCancel(order), false); // cancel cannot replace edit journal
  const order2 = { status: "pending", editState: "", checkoutState: "" };
  assert.equal(claimCancel(order2), true);
  assert.equal(claimEdit(order2), false); // edit cannot start after cancel
  const src = read("backend.js");
  assert.ok((src.match(/\.\.\.noStockClaimInFlight/g) || []).length >= 4);
});

test("checkout compensation: durable journal, retry restores once", async () => {
  const deducts = helpers.makeStockOps("deduct", [{ product: "p1", size: "M", quantity: 2 }]);
  deducts[0].state = "done";
  const comp = helpers.planCompensationOps("order1", deducts, deducts);
  assert.equal(comp.length, 1);
  assert.equal(comp[0].kind, "restore");
  assert.equal(comp[0].compensates, helpers.stockOpToken("order1", deducts[0]));
  // Already-compensated landed ops are not planned again.
  assert.equal(helpers.planCompensationOps("order1", deducts, [...deducts, ...comp]).length, 0);
  let stock = 3, failOnce = true;
  const applied = new Set();
  const { store, adapter } = memoryJournal(comp, async (op) => {
    if (failOnce) { failOnce = false; throw new Error("db down"); }
    const token = helpers.stockOpToken("order1", op);
    if (!applied.has(token)) { applied.add(token); stock += op.quantity; }
  });
  await assert.rejects(() => helpers.runStockOps(comp, adapter), /db down/);
  await helpers.runStockOps(store.ops, adapter); // recovery retry
  assert.equal(stock, 5);
  const src = read("backend.js");
  assert.match(src, /checkoutState: "applying",\s+clientCheckoutKey,\s+stockOps: makeStockOps\("deduct"/);
  assert.match(src, /recoverCheckoutOrders\(\)\.catch/);
  assert.match(src, /setInterval\(/);
  assert.match(src, /runCompensationJournal/);
});

test("image cap leaves base64 headroom under the 4mb JSON limit", () => {
  assert.match(read("public/script.js"), /f\.size > 2\.8 \* 1024 \* 1024/);
  assert.match(read("backend.js"), /under 2\.8 MB/);
  assert.ok(2.8 * 4 / 3 < 4); // base64 expansion stays under 4 MiB
});

// --- Manus final fencing NO-GO fixes (2026-12-25) ---
test("applyOp is one fenced transaction: claim, stock, ledger, mark-done", () => {
  const src = read("backend.js");
  assert.match(src, /await withStockTransaction\(async \(session\) => \{/);
  assert.match(src, /stockOps: \{ \$elemMatch: ownClaim\(op\) \}/);
  assert.match(src, /StockOpLedger\.create\(\[\{/);
  assert.match(src, /"stockOps\.\$\.state": "done"/);
  assert.match(src, /readConcern: \{ level: "snapshot" \}/);
  // Compensation sealing is transactional too.
  assert.match(src, /async function sealCompensationJournal/);
  assert.match(src, /sealCompensationJournal\(\s+orderId, \{ checkoutState: "applying" \}/);
  // Settlement never clears/deletes a journal with ops in flight.
  assert.ok((src.match(/\.\.\.noStockOpsInFlight/g) || []).length >= 5);
});

test("standalone MongoDB fails safe instead of unfenced writes", () => {
  const src = read("backend.js");
  assert.match(src, /TRANSACTIONS_UNAVAILABLE/);
  assert.match(src, /hello\.setName \|\| hello\.msg === "isdbgrid"/);
  assert.match(src, /refusing unfenced stock writes/);
});

test("ledger tokens live outside the product with TTL retention", () => {
  const models = read("models.js");
  assert.match(models, /stockOpLedgerSchema/);
  assert.match(models, /token: \{ type: String, required: true, unique: true \}/);
  assert.match(models, /expireAfterSeconds: STOCK_OP_LEDGER_TTL_SECONDS/);
  assert.match(models, /STOCK_OP_LEDGER_TTL_SECONDS = 90 \* 24 \* 60 \* 60/);
  // Legacy product tokens are still honoured for pre-ledger journals.
  const src = read("backend.js");
  assert.match(src, /appliedStockOps \|\| \[\]\)\.includes\(token\)/);
});

// --- Login-required checkout (2026-12-25) ---
test("safeNextPath only allows same-site return paths", () => {
  assert.equal(helpers.safeNextPath("/formal.html?cart=open"), "/formal.html?cart=open");
  assert.equal(helpers.safeNextPath("/account.html?cart=open#orders"), "/account.html?cart=open#orders");
  assert.equal(helpers.safeNextPath("https://evil.example/phish"), "/index.html");
  assert.equal(helpers.safeNextPath("//evil.example/phish"), "/index.html");
  assert.equal(helpers.safeNextPath("/\\evil.example"), "/index.html");
  assert.equal(helpers.safeNextPath("javascript:alert(1)"), "/index.html");
  assert.equal(helpers.safeNextPath("/login?next=/formal.html"), "/index.html");
  assert.equal(helpers.safeNextPath("", ""), "");
});

test("checkout requires login in the UI and on the server", () => {
  const script = read("public/script.js");
  assert.match(script, /await requireLoginForCheckout\(\)/);
  assert.match(script, /fetch\("\/api\/auth\/me"/);
  assert.match(script, /Please log in to place your order/);
  assert.match(script, /"\/login\?next=" \+ encodeURIComponent\(checkoutReturnPath\(\)\)/);
  assert.match(script, /url\.searchParams\.set\("cart", "open"\)/);
  assert.match(script, /res\.status === 401\) return redirectToLoginForCheckout\(\)/);

  const account = read("public/account.html");
  assert.match(account, /function safeNextPath\(value/);
  assert.match(account, /location\.href = nextAfterLogin \|\| "index\.html"/);
  assert.match(account, /url\.origin !== location\.origin/);

  const backend = read("backend.js");
  assert.match(backend, /app\.post\("\/api\/orders", async \(req, res\) => \{\s+const userId = currentUserId\(req\);\s+if \(!userId\)\s+return res\.status\(401\)/);
  assert.match(backend, /code: "LOGIN_REQUIRED"/);
  assert.match(backend, /order = await Order\.create\(\{\s+user: user\._id,/);
  assert.doesNotMatch(backend, /user: user \? user\._id : undefined/);
  assert.match(backend, /if \(!existing\.user \|\| String\(existing\.user\) !== String\(user\._id\)\)/);
});

// --- Auth flash + cream favicon (2026-12-25) ---
test("header auth state does not flash LOG IN on refresh", () => {
  const css = read("public/style.css");
  assert.match(css, /html:not\(\.auth-ready\) \.nav-actions #accountLink\{color:transparent/);
  assert.match(css, /\.nav-actions\{min-width:252px;justify-content:flex-end\}/);
  assert.match(css, /\.nav-actions #accountLink\{min-width:118px/);

  const script = read("public/script.js");
  assert.match(script, /atelier-auth-display-v1/);
  assert.match(script, /if \(cachedDisplay\) renderLoggedInHeader\(cachedDisplay\)/);
  assert.match(script, /cacheAuthDisplay\(user\)/);
  assert.match(script, /clearAuthDisplay\(\);\s+renderLoggedOutHeader\(\)/);
  // Display cache holds name/avatar only, never credentials or ids.
  const cacheBlock = script.match(/const cacheAuthDisplay = \(user\) => \{[\s\S]*?\n  \};/)[0];
  assert.match(cacheBlock, /name:/);
  assert.match(cacheBlock, /avatar:/);
  assert.doesNotMatch(cacheBlock, /token|password|user\.id|email/);
  assert.match(read("public/account.html"), /atelier-auth-display-v1/);
});

test("favicon is the cream thimble on a dark rounded background", () => {
  const manifest = JSON.parse(read("public/site.webmanifest"));
  assert.equal(manifest.theme_color, "#26221d");
  assert.match(manifest.icons[0].src, /^favicon\.png\?v=cream1$/);
  assert.equal(manifest.icons[1].src, "thimble-icon-cream.png");
  assert.match(read("public/index.html"), /href="favicon\.png\?v=cream1"/);
  assert.match(read("public/script.js"), /fav\.href = "\/favicon\.png\?v=cream1"/);
  const png = fs.readFileSync(path.join(__dirname, "..", "public", "favicon.png"));
  assert.equal(png.readUInt32BE(16), 64); // IHDR width
  assert.equal(png.readUInt32BE(20), 64); // IHDR height
});

test("payment proof validation: real image only, size capped", () => {
  const png = "data:image/png;base64," + Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3]).toString("base64");
  assert.equal(helpers.validatePaymentProof(png), png);
  const jpg = "data:image/jpeg;base64," + Buffer.from([0xff,0xd8,0xff,0xe0,1,2]).toString("base64");
  assert.equal(helpers.validatePaymentProof(jpg), jpg);
  // Declared PNG but not PNG bytes, and non-images, are rejected.
  assert.throws(() => helpers.validatePaymentProof("data:image/png;base64," + Buffer.from("hello world").toString("base64")));
  assert.throws(() => helpers.validatePaymentProof("data:text/html;base64,PHNjcmlwdD4="));
  assert.throws(() => helpers.validatePaymentProof(""));
  const big = Buffer.alloc(Math.floor(2.8 * 1024 * 1024) + 10);
  big[0] = 0xff; big[1] = 0xd8; big[2] = 0xff;
  assert.throws(() => helpers.validatePaymentProof("data:image/jpeg;base64," + big.toString("base64")), /too large/);
});

test("payment proof never leaks into order lists; flow wired end to end", () => {
  const safe = helpers.publicOrder({ _id: "x", paymentStatus: "receipt_uploaded", paymentProof: "data:image/png;base64,AAA", paymentProofUploadedAt: new Date() });
  assert.equal(safe.paymentProof, undefined);
  assert.equal(safe.hasPaymentProof, true);
  const backend = read("backend.js");
  assert.match(backend, /app\.post\("\/api\/orders\/:id\/payment-proof"/);
  assert.match(backend, /app\.get\("\/api\/orders\/:id\/payment-proof"/);
  assert.match(backend, /app\.patch\("\/api\/orders\/:id\/payment-status", requireAdmin/);
  assert.match(read("models.js"), /paymentProof: \{ type: String, default: "", select: false \}/);
  const payment = read("public/payment.html");
  assert.match(payment, /id="proofForm"/);
  assert.match(payment, /2\.8\*1024\*1024/);
  assert.match(payment, /Send receipt on WhatsApp/);
  assert.match(read("public/account.html"), /awaiting verification/);
  const admin = read("admin/orders.html");
  assert.match(admin, /View receipt/);
  assert.match(admin, /Verify payment/);
});
