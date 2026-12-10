import { db } from '../db.js';

// Data access for the orders and order_items tables.

export function findAllOrders() {
  return db
    .prepare(
      `SELECT o.id, o.status, o.total_amount, o.created_at,
              c.full_name AS customer_name
         FROM orders o
         JOIN customers c ON c.id = o.customer_id
        ORDER BY o.created_at DESC`
    )
    .all();
}

export function findOrderById(orderId) {
  return db
    .prepare(
      `SELECT o.id, o.status, o.total_amount, o.created_at, o.customer_id, o.tracking_number,
              c.full_name AS customer_name
         FROM orders o
         JOIN customers c ON c.id = o.customer_id
        WHERE o.id = ?`
    )
    .get(orderId);
}

export function findOrderItems(orderId) {
  return db
    .prepare(
      `SELECT oi.product_id, oi.quantity, oi.unit_price,
              p.name AS product_name
         FROM order_items oi
         JOIN products p ON p.id = oi.product_id
        WHERE oi.order_id = ?`
    )
    .all(orderId);
}

export function updateOrderStatus(orderId, status) {
  db.prepare(`UPDATE orders SET status = ? WHERE id = ?`).run(status, orderId);
}
