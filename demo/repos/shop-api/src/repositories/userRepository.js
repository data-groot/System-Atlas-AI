import { db } from '../db.js';

// Data access for the users table (staff accounts, not customers).

export function findUserByEmail(email) {
  return db
    .prepare(
      `SELECT id, email, password_hash, role
         FROM users
        WHERE email = ?`
    )
    .get(email);
}
