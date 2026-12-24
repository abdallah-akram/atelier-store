const mongoose = require("mongoose");

async function connectDB() {
  if (mongoose.connection.readyState === 1) return;
  const uri =
    process.env.MONGO_URI || "mongodb://127.0.0.1:27017/storeproducts";

  // Give up after 5 seconds if the server can't be reached (default is 30)
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });

  const { host, name } = mongoose.connection;
  console.log(`MongoDB connected: ${host}/${name}`);

  // Log problems that happen later, while the app is running
  mongoose.connection.on("error", (err) =>
    console.error("MongoDB error:", err.message),
  );
  mongoose.connection.on("disconnected", () =>
    console.log("MongoDB disconnected"),
  );
}

module.exports = connectDB;
