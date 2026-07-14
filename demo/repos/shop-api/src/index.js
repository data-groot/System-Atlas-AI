import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import ordersRouter from './routes/orders.js';
import paymentsRouter from './routes/payments.js';
import authRouter from './routes/auth.js';
import analyticsRouter from './routes/analytics.js';
import { requireAuth } from './middleware/auth.js';

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

// Public routes
app.use('/api/auth', authRouter);

// Authenticated routes
app.use('/api/orders', requireAuth, ordersRouter);
app.use('/api/payments', requireAuth, paymentsRouter);
app.use('/api/analytics', requireAuth, analyticsRouter);

const port = process.env.PORT || 3001;
app.listen(port, () => {
  console.log(`shop-api listening on :${port}`);
});
