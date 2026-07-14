import { insertPayment } from '../repositories/paymentRepository.js';
import { findOrderById, updateOrderStatus } from '../repositories/orderRepository.js';

// Payment processing: records the payment, then marks the order as paid.
export async function processPayment(orderId, method) {
  const order = findOrderById(orderId);
  if (!order) throw new Error('Order not found');
  if (order.status !== 'pending') throw new Error(`Order is ${order.status}, cannot pay`);

  const payment = insertPayment({
    orderId,
    amount: order.total_amount,
    method,
    status: 'captured',
  });

  updateOrderStatus(orderId, 'paid');
  return payment;
}
