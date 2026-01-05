// src/modules/billing/plan/plan.routes.ts
import { Router } from 'express';
import { planController } from './plan.controller.js';

const router = Router();

/* ===============================
   PUBLIC ROUTE (Frontend Pricing)
=============================== */
router.get('/plans', (req, res) =>
  planController.getActivePlans(req, res),
);

/* ===============================
   ADMIN ROUTES
=============================== */
router.get('/admin/plans', (req, res) =>
  planController.getAllPlans(req, res),
);

router.post('/admin/plans', (req, res) =>
  planController.createPlan(req, res),
);

router.put('/admin/plans/:id', (req, res) =>
  planController.updatePlan(req, res),
);

router.delete('/admin/plans/:id', (req, res) =>
  planController.deletePlan(req, res),
);

export default router;
