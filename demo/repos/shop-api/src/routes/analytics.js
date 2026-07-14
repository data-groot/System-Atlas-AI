import { Router } from 'express';
import { revenueSummary } from '../services/analyticsService.js';

const router = Router();

// GET /api/analytics/revenue — total revenue and monthly breakdown.
router.get('/revenue', async (req, res) => {
  const summary = await revenueSummary();
  res.json(summary);
});

export default router;
