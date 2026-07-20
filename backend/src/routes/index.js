import { Router } from 'express';
import workspaceRoutes from './workspaceRoutes.js';
import sourceRoutes from './sourceRoutes.js';
import repoRoutes from './repoRoutes.js';
import databaseRoutes from './databaseRoutes.js';
import graphRoutes from './graphRoutes.js';
import datasetRoutes from './datasetRoutes.js';
import askRoutes from './askRoutes.js';
import reportRoutes from './reportRoutes.js';

import { authMiddleware, publicConfig } from '../auth/middleware.js';

/** All API routes, grouped by domain (previously one monolithic api.js). */
const router = Router();

// Public: what the frontend needs before sign-in (mode + Firebase web config).
router.get('/config', (req, res) => res.json(publicConfig()));

// Everything below requires an authenticated user (demo mode: shared 'demo' user).
router.use(authMiddleware());
router.use(workspaceRoutes);
router.use(sourceRoutes);
router.use(repoRoutes);
router.use(databaseRoutes);
router.use(graphRoutes);
router.use(datasetRoutes);
router.use(askRoutes);
router.use(reportRoutes);

export default router;
