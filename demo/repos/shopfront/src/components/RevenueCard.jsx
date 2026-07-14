// Summary card showing total revenue and a small monthly breakdown list.
export default function RevenueCard({ total, monthly }) {
  return (
    <section className="revenue-card">
      <h2>Total revenue</h2>
      <p className="big-number">${Number(total).toLocaleString()}</p>
      <ul>
        {(monthly || []).map((m) => (
          <li key={m.month}>
            {m.month}: ${Number(m.revenue).toLocaleString()}
          </li>
        ))}
      </ul>
    </section>
  );
}
