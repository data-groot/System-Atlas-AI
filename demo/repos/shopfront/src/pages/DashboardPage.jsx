import { useEffect, useState } from 'react';
import { fetchRevenueSummary, fetchOrders } from '../api/client.js';
import RevenueCard from '../components/RevenueCard.jsx';
import OrderStatusBadge from '../components/OrderStatusBadge.jsx';

// Main dashboard: revenue summary plus the five most recent orders.
export default function DashboardPage() {
  const [summary, setSummary] = useState(null);
  const [recentOrders, setRecentOrders] = useState([]);

  useEffect(() => {
    fetchRevenueSummary().then(setSummary);
    fetchOrders().then((orders) => setRecentOrders(orders.slice(0, 5)));
  }, []);

  return (
    <main className="dashboard">
      <h1>Dashboard</h1>
      {summary && <RevenueCard total={summary.totalRevenue} monthly={summary.monthly} />}
      <section>
        <h2>Recent orders</h2>
        <ul>
          {recentOrders.map((order) => (
            <li key={order.id}>
              #{order.id} — {order.customerName} — ${order.total}
              <OrderStatusBadge status={order.status} />
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
