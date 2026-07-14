import Database from 'better-sqlite3';
import dotenv from 'dotenv';

dotenv.config();

// Single shared SQLite connection. DATABASE_PATH points at the shop database file.
export const db = new Database(process.env.DATABASE_PATH || './shop.db', {
  fileMustExist: true,
});
db.pragma('foreign_keys = ON');
