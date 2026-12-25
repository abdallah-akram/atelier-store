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
