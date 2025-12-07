// src/modules/billing/billing.routes.ts
import { Router } from 'express';
import { billingController } from './billing.controller.js';
import { authMiddleware } from '../../middlewares/auth.middleware.js';
import { allowRoles } from '../../middlewares/rbac.middleware.js';

const router = Router();

/**
 * Create checkout session
 * USER or ADMIN can purchase a plan
 */
router.post(
  '/create-checkout-session',
  authMiddleware(true),
  allowRoles('USER', 'ADMIN'),
  (req, res) => billingController.createCheckoutSession(req, res),
);

/**
 * Verify payment (any logged-in user)
 */
router.get('/verify', authMiddleware(true), allowRoles('USER', 'ADMIN'), (req, res) =>
  billingController.verifyPayment(req, res),
);

export default router;
