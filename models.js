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
    kind: { type: String, enum: ["deduct", "restore"], required: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
    size: { type: String, default: "One size" },
    quantity: { type: Number, required: true, min: 1 },
    state: { type: String, enum: ["pending", "applying", "done", "skipped"], default: "pending" },
    claimedAt: { type: Date, default: null },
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
