// Central API client for the Shop backend (shop-api).
// All HTTP calls from the frontend go through this module.
const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001';

async function request(method, path, body) {
  const token = localStorage.getItem('shop_token');
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`API error ${res.status}`);
  return res.json();
}

export function fetchOrders() {
  return request('GET', '/api/orders');
}

export function fetchOrder(orderId) {
  return request('GET', `/api/orders/${orderId}`);
}

export function fetchRevenueSummary() {
  return request('GET', '/api/analytics/revenue');
}

export function createPayment(payment) {
  return request('POST', '/api/payments', payment);
}

export function login(email, password) {
  return request('POST', '/api/auth/login', { email, password });
}
