// Vercel serverless entry point.
// Vercel only turns files under api/ into functions, so rewrites must
// target this file (destination "/api"), not /backend.js at the repo
// root — a rewrite to a non-function path 404s. The Express app in
// ../backend.js keeps all routing (/api/*, /admin/*, /login, /register);
// Vercel rewrites preserve the original request path for the function,
// so Express sees e.g. /admin/orders.html and /api/site-rating.
module.exports = require("../backend.js");
