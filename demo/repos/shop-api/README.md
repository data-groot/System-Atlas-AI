# shop-api

REST API for the Shop platform.

Layers: `routes/` (HTTP) → `services/` (business logic) → `repositories/` (SQL) → SQLite.

| Route | Auth | Purpose |
|---|---|---|
| `POST /api/auth/login` | public | issue JWT |
| `GET /api/orders` | JWT | list orders |
| `GET /api/orders/:id` | JWT | order detail with items + payment |
| `POST /api/payments` | JWT | capture payment, mark order paid |
| `GET /api/analytics/revenue` | JWT | revenue totals by month |
