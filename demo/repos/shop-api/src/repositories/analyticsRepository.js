import { db } from '../db.js';

// Read-only aggregate queries used by the analytics endpoints.

export function totalRevenue() {
  const row = db
    .prepare(
      `SELECT SUM(o.total_amount) AS total
         FROM orders o
        WHERE o.status IN ('paid', 'shipped', 'delivered')`
    )
    .get();
  return row.total || 0;
}

export function revenueByMonth() {
  return db
    .prepare(
      `SELECT strftime('%Y-%m', o.created_at) AS month,
              SUM(o.total_amount) AS revenue
         FROM orders o
        WHERE o.status IN ('paid', 'shipped', 'delivered')
        GROUP BY strftime('%Y-%m', o.created_at)
        ORDER BY month`
    )
    .all();
}
