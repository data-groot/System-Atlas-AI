-- Seed data for the Shop demo database

INSERT INTO customers (full_name, email, country, created_at) VALUES
('Amara Okafor', 'amara@example.com', 'Nigeria', '2025-09-14 10:22:00'),
('Liam Chen', 'liam@example.com', 'USA', '2025-09-20 15:03:00'),
('Sofia Reyes', 'sofia@example.com', 'Mexico', '2025-10-02 09:41:00'),
('Noah Fischer', 'noah@example.com', 'Germany', '2025-10-18 12:15:00'),
('Priya Sharma', 'priya@example.com', 'India', '2025-11-05 08:30:00'),
('Emma Dubois', 'emma@example.com', 'France', '2025-11-22 17:55:00'),
('Yusuf Kaya', 'yusuf@example.com', 'Turkey', '2025-12-10 11:12:00'),
('Grace Kim', 'grace@example.com', 'South Korea', '2026-01-08 14:44:00');

INSERT INTO products (name, category, price, active) VALUES
('Trail Runner Shoes', 'footwear', 129.99, 1),
('Everyday Backpack', 'bags', 89.50, 1),
('Merino Wool Hoodie', 'apparel', 149.00, 1),
('Insulated Water Bottle', 'accessories', 34.95, 1),
('Camp Lantern', 'outdoor', 45.00, 1),
('Down Jacket', 'apparel', 249.00, 1),
('Hiking Socks 3-pack', 'apparel', 24.99, 1),
('Titanium Mug', 'outdoor', 39.00, 0);

INSERT INTO orders (customer_id, status, total_amount, created_at) VALUES
(1, 'delivered', 219.49, '2025-10-03 10:05:00'),
(2, 'delivered', 129.99, '2025-10-11 16:20:00'),
(3, 'delivered', 398.00, '2025-10-25 13:37:00'),
(1, 'delivered', 89.50, '2025-11-04 09:12:00'),
(4, 'delivered', 283.95, '2025-11-15 18:40:00'),
(5, 'shipped', 149.00, '2025-12-01 11:25:00'),
(2, 'delivered', 522.99, '2025-12-09 15:50:00'),
(6, 'shipped', 69.94, '2025-12-19 10:33:00'),
(3, 'delivered', 249.00, '2026-01-06 12:08:00'),
(7, 'paid', 164.94, '2026-01-14 14:17:00'),
(5, 'paid', 129.99, '2026-01-27 08:55:00'),
(8, 'shipped', 273.99, '2026-02-05 17:02:00'),
(4, 'paid', 45.00, '2026-02-16 09:48:00'),
(6, 'delivered', 149.00, '2026-02-24 13:29:00'),
(8, 'pending', 89.50, '2026-03-03 10:11:00'),
(1, 'paid', 313.95, '2026-03-12 15:36:00'),
(7, 'pending', 24.99, '2026-03-21 11:59:00'),
(2, 'cancelled', 249.00, '2026-03-28 16:44:00'),
(5, 'refunded', 149.00, '2026-04-02 10:20:00');

-- Carriers assign tracking numbers once an order ships.
UPDATE orders SET tracking_number = printf('TRK%05d', id) WHERE status IN ('shipped', 'delivered');

INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES
(1, 1, 1, 129.99), (1, 2, 1, 89.50),
(2, 1, 1, 129.99),
(3, 3, 1, 149.00), (3, 6, 1, 249.00),
(4, 2, 1, 89.50),
(5, 6, 1, 249.00), (5, 4, 1, 34.95),
(6, 3, 1, 149.00),
(7, 6, 1, 249.00), (7, 3, 1, 149.00), (7, 1, 1, 129.99), (7, 7, 1, 24.99) ,
(8, 4, 2, 34.95),
(9, 6, 1, 249.00),
(10, 1, 1, 129.99), (10, 4, 1, 34.95),
(11, 1, 1, 129.99),
(12, 6, 1, 249.00), (12, 7, 1, 24.99),
(13, 5, 1, 45.00),
(14, 3, 1, 149.00),
(15, 2, 1, 89.50),
(16, 6, 1, 249.00), (16, 4, 1, 34.95), (16, 5, 1, 45.00) ,
(17, 7, 1, 24.99),
(18, 6, 1, 249.00);

INSERT INTO payments (order_id, amount, method, status, paid_at) VALUES
(1, 219.49, 'card', 'captured', '2025-10-03 10:06:11'),
(2, 129.99, 'paypal', 'captured', '2025-10-11 16:21:03'),
(3, 398.00, 'card', 'captured', '2025-10-25 13:38:44'),
(4, 89.50, 'card', 'captured', '2025-11-04 09:13:27'),
(5, 283.95, 'bank_transfer', 'captured', '2025-11-15 18:42:10'),
(6, 149.00, 'card', 'captured', '2025-12-01 11:26:31'),
(7, 522.99, 'card', 'captured', '2025-12-09 15:51:22'),
(8, 69.94, 'paypal', 'captured', '2025-12-19 10:34:15'),
(9, 249.00, 'card', 'captured', '2026-01-06 12:09:38'),
(10, 164.94, 'paypal', 'captured', '2026-01-14 14:18:29'),
(11, 129.99, 'card', 'captured', '2026-01-27 08:56:47'),
(12, 273.99, 'card', 'captured', '2026-02-05 17:03:56'),
(13, 45.00, 'bank_transfer', 'captured', '2026-02-16 09:49:33'),
(14, 149.00, 'card', 'captured', '2026-02-24 13:30:05'),
(16, 313.95, 'card', 'captured', '2026-03-12 15:37:41'),
(18, 249.00, 'card', 'refunded', '2026-03-28 16:45:12'),
(19, 149.00, 'paypal', 'refunded', '2026-04-02 10:21:40');

-- password for both accounts: "password123" (bcrypt)
INSERT INTO users (email, password_hash, role) VALUES
('admin@shop.example', '$2a$10$Xh8pP1yqN0mVYFHkzQKQPeGvVYQxq4kK9yZ1jW7uJmO3nT5rB6aCu', 'admin'),
('staff@shop.example', '$2a$10$Yh9qQ2zrO1nWZGIl0RLRQfHwWZRyr5lL0zA2kX8vKnP4oU6sC7bDv', 'staff');
