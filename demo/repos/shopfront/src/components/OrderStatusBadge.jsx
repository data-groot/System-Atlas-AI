// Colored badge for an order's status (pending, paid, shipped, delivered, cancelled).
const COLORS = {
  pending: '#b45309',
  paid: '#1d4ed8',
  shipped: '#7c3aed',
  delivered: '#15803d',
  cancelled: '#b91c1c',
};

export default function OrderStatusBadge({ status }) {
  return (
    <span className="status-badge" style={{ backgroundColor: COLORS[status] || '#6b7280' }}>
      {status}
    </span>
  );
}
