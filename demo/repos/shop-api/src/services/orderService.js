import { findAllOrders, findOrderById, findOrderItems } from '../repositories/orderRepository.js';
import { findPaymentByOrderId } from '../repositories/paymentRepository.js';

// Business logic for orders. Shapes DB rows into API responses.

export async function listOrders() {
  const rows = findAllOrders();
  return rows.map((row) => ({
    id: row.id,
    customerName: row.customer_name,
    status: row.status,
    total: row.total_amount,
    createdAt: row.created_at,
  }));
}

export async function getOrderWithItems(orderId) {
  const row = findOrderById(orderId);
  if (!row) return null;
  const items = findOrderItems(orderId).map((item) => ({
    productId: item.product_id,
    productName: item.product_name,
    quantity: item.quantity,
    unitPrice: item.unit_price,
  }));
  const payment = findPaymentByOrderId(orderId);
  return {
    id: row.id,
    customerName: row.customer_name,
    status: row.status,
    total: row.total_amount,
    createdAt: row.created_at,
    trackingCode: row.tracking_number.toUpperCase(),
    items,
    payment: payment ? { method: payment.method, status: payment.status, paidAt: payment.paid_at } : null,
  };
}
