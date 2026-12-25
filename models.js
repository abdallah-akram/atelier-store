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
    // LEGACY idempotency markers (pre-ledger journals): tokens written
    // by the old code in the same atomic update that moved stock. New
    // ops record their token in StockOpLedger instead, so this array no
    // longer grows; it is only read so an op journalled before the
    // ledger existed can never replay. Safe to clear once no journal
    // from that era can still be in flight.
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
    // Unique per journal instance; recorded in StockOpLedger in the
    // same transaction as the movement so replays never double-move.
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
    // Manual Vodafone Cash / InstaPay confirmation: the customer uploads
    // a receipt screenshot, then admin verifies or rejects it. The image
    // itself is select:false so order lists/public APIs never carry it;
    // only the owner-or-admin proof endpoint selects it explicitly.
    paymentStatus: {
      type: String,
      enum: ["unpaid", "receipt_uploaded", "verified", "rejected"],
      default: "unpaid",
    },
    paymentProof: { type: String, default: "", select: false },
    paymentReference: { type: String, default: "", trim: true },
    paymentProofUploadedAt: { type: Date, default: null },
    paymentReviewedAt: { type: Date, default: null },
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

// Idempotency ledger for journalled stock movements, kept OUT of the
// product document so it cannot grow unbounded there. One row per
// applied op token, inserted in the same MongoDB transaction as the
// stock movement and the journal mark-done. TTL retention is 90 days:
// a journal is settled (done/compensated and cleared) within minutes
// of creation, so a token only has to outlive its journal, and 90 days
// is far beyond any resumable journal's lifetime.
const STOCK_OP_LEDGER_TTL_SECONDS = 90 * 24 * 60 * 60;
const stockOpLedgerSchema = new mongoose.Schema({
  token: { type: String, required: true, unique: true },
  order: { type: mongoose.Schema.Types.ObjectId, ref: "Order" },
  product: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
  kind: { type: String, enum: ["deduct", "restore"], required: true },
  size: { type: String, default: "One size" },
  quantity: { type: Number, required: true, min: 1 },
  createdAt: { type: Date, default: Date.now },
});
stockOpLedgerSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: STOCK_OP_LEDGER_TTL_SECONDS },
);

module.exports = {
  STOCK_OP_LEDGER_TTL_SECONDS,
  StockOpLedger: mongoose.model("StockOpLedger", stockOpLedgerSchema),
  SiteRating,
  User: mongoose.model("User", userSchema),
  Product: mongoose.model("Product", productSchema),
  Order: mongoose.model("Order", orderSchema),
  Review: mongoose.model("Review", reviewSchema),
};
