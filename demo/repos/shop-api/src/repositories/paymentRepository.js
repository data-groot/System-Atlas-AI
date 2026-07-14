import { db } from '../db.js';

// Data access for the payments table.

export function insertPayment({ orderId, amount, method, status }) {
  const result = db
    .prepare(
      `INSERT INTO payments (order_id, amount, method, status, paid_at)
       VALUES (?, ?, ?, ?, datetime('now'))`
    )
    .run(orderId, amount, method, status);
  return { id: result.lastInsertRowid, orderId, amount, method, status };
}

export function findPaymentByOrderId(orderId) {
  return db
    .prepare(
      `SELECT id, order_id, amount, method, status, paid_at
         FROM payments
        WHERE order_id = ?`
    )
    .get(orderId);
}
