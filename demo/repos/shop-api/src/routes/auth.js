import { Router } from 'express';
import { authenticate } from '../services/authService.js';

const router = Router();

// POST /api/auth/login — verify credentials and issue a JWT.
router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  const result = await authenticate(email, password);
  if (!result) return res.status(401).json({ error: 'Invalid credentials' });
  res.json(result);
});

export default router;
