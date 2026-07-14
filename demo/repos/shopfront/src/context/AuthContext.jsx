import { createContext, useContext, useState } from 'react';
import { login } from '../api/client.js';

// Holds the signed-in user and JWT. The token is persisted to localStorage
// and attached to every API request by api/client.js.
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    const raw = localStorage.getItem('shop_user');
    return raw ? JSON.parse(raw) : null;
  });

  async function signIn(email, password) {
    const { token, user: profile } = await login(email, password);
    localStorage.setItem('shop_token', token);
    localStorage.setItem('shop_user', JSON.stringify(profile));
    setUser(profile);
  }

  function signOut() {
    localStorage.removeItem('shop_token');
    localStorage.removeItem('shop_user');
    setUser(null);
  }

  return <AuthContext.Provider value={{ user, signIn, signOut }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
