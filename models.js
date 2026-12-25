const mongoose = require("mongoose");

const productSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    category: { type: String, required: true },
    price: { type: Number, required: true, min: 0 }, // in EGP
    // Per-size stock is the source of truth; `stock` is the derived total,
    // kept in sync by the backend for existing dashboard/stats code.
    sizes: [
      {
        _id: false,
        label: { type: String, required: true, trim: true },
        stock: { type: Number, default: 0, min: 0 },
      },
    ],
    stock: { type: Number, default: 0, min: 0 },
    // Idempotency markers for journalled stock movements: an op's token
    // is added in the SAME atomic update that moves stock, so replaying
    // an op after a crash (stock moved, journal not yet marked done)
    // is a no-op instead of a second movement.
    // Growth note: one short token per stock movement, kept (not pruned)
    // because pruning could let a still-journalled op replay; revisit
    // with timestamped tokens + a retention window if volume grows.
    appliedStockOps: { type: [String], default: [] },
    description: { type: String, default: "" },
    image: { type: String, default: "" },
    // Rating comes from customers' reviews, not from the dashboard
    rating: { type: Number, default: 0, min: 0, max: 5 },
    reviewsCount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    // Stored as "salt:hash" (scrypt), never the plain password
    passwordHash: { type: String, required: true },
    phone: { type: String, default: "", trim: true },
    phone2: { type: String, default: "", trim: true },
    address: { type: String, default: "", trim: true },
    city: { type: String, default: "", trim: true },
    avatar: { type: String, default: "" },
  },
  { timestamps: true },
);

const orderItemSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
    name: String,
    image: String,
    price: { type: Number, required: true },
    quantity: { type: Number, required: true, min: 1 },
    size: { type: String, default: "" },
  },
  { _id: false },
);
// One journalled stock movement. An op is claimed (pending -> applying)
// atomically before stock moves and marked done after, so a failed or
// interrupted edit/cancel can be retried without moving stock twice.
const stockOpSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    // Unique per journal instance; recorded on the product when the
    // movement lands (see appliedStockOps) so replays never double-move.
    opId: { type: String, default: "" },
    kind: { type: String, enum: ["deduct", "restore"], required: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
    size: { type: String, default: "One size" },
    quantity: { type: Number, required: true, min: 1 },
    state: { type: String, enum: ["pending", "applying", "done", "skipped"], default: "pending" },
    claimedAt: { type: Date, default: null },
    // For compensation ops: token of the landed op this one reverses.
    compensates: { type: String, default: "" },
  },
  { _id: false },
);

const orderSchema = new mongoose.Schema(
  {
    // Who ordered, plus the delivery details given at checkout
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    customer: {
      name: { type: String, default: "" },
      email: { type: String, default: "" },
      phone: { type: String, default: "" },
      phone2: { type: String, default: "" },
      address: { type: String, default: "" },
      city: { type: String, default: "" },
      notes: { type: String, default: "" },
    },
    subtotal: { type: Number, default: 0 },
    shippingFee: { type: Number, default: 0 },
    items: [orderItemSchema],
    // Stock journal / idempotency state for edit + cancel (see backend.js)
    stockOps: [stockOpSchema],
    stockRestored: { type: Boolean, default: false },
    stockRestorePending: { type: Boolean, default: false },
    editState: { type: String, enum: ["", "applying", "compensating"], default: "" },
    editKey: { type: String, default: "" },
    // Checkout journal: the order is persisted BEFORE stock is deducted.
    // "applying" = deduct ops in flight, "compensating" = returning
    // stock after a failed checkout. Either state is resumable by the
    // recovery sweep, so a crash never strands deducted stock.
    checkoutState: { type: String, enum: ["", "applying", "compensating"], default: "" },
    // Client-generated idempotency key: retrying checkout with the same
    // key resumes/returns the same order instead of ordering twice.
    clientCheckoutKey: { type: String, default: "" },
    pendingItems: [orderItemSchema],
    pendingTotals: {
      subtotal: { type: Number, default: 0 },
      shippingFee: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },
    total: { type: Number, required: true },
    paymentMethod: { type: String, default: "Cash on delivery" },
    cancelReason: { type: String, default: "" },
    status: {
      type: String,
      enum: ["pending", "preparing", "shipped", "delivered", "cancelled"],
      default: "pending",
    },
  },
  { timestamps: true },
);
// One order per client checkout key (orders without a key are exempt).
orderSchema.index(
  { clientCheckoutKey: 1 },
  { unique: true, partialFilterExpression: { clientCheckoutKey: { $gt: "" } } },
);

// Written by customers on the shop site, shown in the dashboard later
const reviewSchema = new mongoose.Schema(
  {
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    customerName: { type: String, required: true, trim: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, default: "", trim: true },
  },
  { timestamps: true },
);

const siteRatingSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    stars: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, default: "" },
  },
  { timestamps: true },
);
const SiteRating = mongoose.model("SiteRating", siteRatingSchema);

module.exports = {
  SiteRating,
  User: mongoose.model("User", userSchema),
  Product: mongoose.model("Product", productSchema),
  Order: mongoose.model("Order", orderSchema),
  Review: mongoose.model("Review", reviewSchema),
};
