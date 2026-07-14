import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

export default function NavBar() {
  const { user, signOut } = useAuth();
  return (
    <nav>
      <Link to="/">Dashboard</Link>
      <Link to="/orders">Orders</Link>
      <Link to="/checkout">Checkout</Link>
      {user ? <button onClick={signOut}>Sign out</button> : <Link to="/login">Sign in</Link>}
    </nav>
  );
}
