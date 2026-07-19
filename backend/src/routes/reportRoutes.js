import { Router } from 'express';
import { listReports, addReport, deleteReport } from '../store/workspaceStore.js';

const router = Router();

router.get('/reports', (req, res) => res.json(listReports()));

router.post('/reports', (req, res) => {
  const { title, content } = req.body || {};
  if (!title || !content) return res.status(400).json({ error: 'title and content are required' });
  res.status(201).json(addReport({ title, content }));
});

router.delete('/reports/:id', (req, res) => {
  deleteReport(req.params.id);
  res.status(204).end();
});

export default router;
