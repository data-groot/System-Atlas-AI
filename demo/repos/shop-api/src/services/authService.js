import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { findUserByEmail } from '../repositories/userRepository.js';

// Credential check + JWT issuing. Tokens expire after 12 hours.
export async function authenticate(email, password) {
  const user = findUserByEmail(email);
  if (!user) return null;
  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) return null;
  const token = jwt.sign({ sub: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: '12h' });
  return { token, user: { id: user.id, email: user.email, role: user.role } };
}
