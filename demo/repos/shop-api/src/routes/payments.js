import { Router } from 'express';
import { processPayment } from '../services/paymentService.js';

const router = Router();

// POST /api/payments — take a payment for an order.
// Body: { orderId, method }
router.post('/', async (req, res) => {
  const { orderId, method } = req.body;
  if (!orderId || !method) {
    return res.status(400).json({ error: 'orderId and method are required' });
  }
  try {
    const payment = await processPayment(orderId, method);
    res.status(201).json(payment);
  } catch (err) {
    res.status(422).json({ error: err.message });
  }
});

export default router;
