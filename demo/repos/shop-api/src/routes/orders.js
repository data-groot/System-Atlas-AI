import { Router } from 'express';
import { listOrders, getOrderWithItems } from '../services/orderService.js';

const router = Router();

// GET /api/orders — list all orders with customer name, status, and total.
router.get('/', async (req, res) => {
  const orders = await listOrders();
  res.json(orders);
});

// GET /api/orders/:id — one order with line items and payment info.
router.get('/:id', async (req, res) => {
  const order = await getOrderWithItems(Number(req.params.id));
  if (!order) return res.status(404).json({ error: 'Order not found' });
  res.json(order);
});

export default router;
