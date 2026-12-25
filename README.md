# ELLIOT STORE
Menswear store. Node/Express/Mongoose, static frontend in public/.
Env: MONGO_URI, ADMIN_USERNAME, ADMIN_PASSWORD, SESSION_SECRET (required in production).
Run: npm install && npm start. Seed: admin dashboard > Load sample stock.
MongoDB must be a replica set (e.g. Atlas): journalled stock movements
(checkout/edit/cancel) run in transactions with fencing. On a standalone
MongoDB those operations fail safe (TRANSACTIONS_UNAVAILABLE) instead of
writing stock unfenced.
