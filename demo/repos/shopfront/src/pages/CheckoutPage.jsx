import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createPayment } from '../api/client.js';

// Checkout form: collects a payment method and submits a payment
// for the current order via POST /api/payments.
export default function CheckoutPage() {
  const [method, setMethod] = useState('card');
  const [error, setError] = useState(null);
  const navigate = useNavigate();

  async function handleSubmit(event) {
    event.preventDefault();
    try {
      const orderId = Number(new URLSearchParams(window.location.search).get('orderId'));
      await createPayment({ orderId, method });
      navigate(`/orders/${orderId}`);
    } catch (err) {
      setError('Payment failed. Please try again.');
    }
  }

  return (
    <main>
      <h1>Checkout</h1>
      <form onSubmit={handleSubmit}>
        <label>
          Payment method
          <select value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="card">Card</option>
            <option value="paypal">PayPal</option>
            <option value="bank_transfer">Bank transfer</option>
          </select>
        </label>
        <button type="submit">Pay now</button>
        {error && <p className="error">{error}</p>}
      </form>
    </main>
  );
}
