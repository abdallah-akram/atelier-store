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
    items: [
      {
        _id: false,
        // "ref" links the order item to a document in the products collection
        product: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
        name: String, // name at the time of the order
        image: String, // product image at the time of the order
        price: { type: Number, required: true }, // price at the time of the order
        quantity: { type: Number, required: true, min: 1 },
        size: { type: String, default: "" },
      },
    ],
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
