import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { fetchOrder } from '../api/client.js';
import OrderStatusBadge from '../components/OrderStatusBadge.jsx';

// Detail view for a single order, including line items and payment state.
export default function OrderDetailPage() {
  const { orderId } = useParams();
  const [order, setOrder] = useState(null);

  useEffect(() => {
    fetchOrder(orderId).then(setOrder);
  }, [orderId]);

  if (!order) return <p>Loading…</p>;

  return (
    <main>
      <h1>Order #{order.id}</h1>
      <OrderStatusBadge status={order.status} />
      <p>Customer: {order.customerName}</p>
      <p>Placed: {order.createdAt}</p>
      <h2>Items</h2>
      <ul>
        {order.items.map((item) => (
          <li key={item.productId}>
            {item.productName} × {item.quantity} @ ${item.unitPrice}
          </li>
        ))}
      </ul>
      <p>
        <strong>Total: ${order.total.toFixed(2)}</strong>
      </p>
      {order.payment && (
        <p>
          Paid via {order.payment.method} — {order.payment.status}
        </p>
      )}
    </main>
  );
}
