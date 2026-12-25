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
  assert.match(read("public/script.js"), /f\.size > 3 \* 1024 \* 1024/);
});

test("package.json pins Node 22.x LTS", () => {
  assert.equal(JSON.parse(read("package.json")).engines.node, "22.x");
});
