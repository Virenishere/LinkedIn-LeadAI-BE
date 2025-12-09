import { Router } from 'express';
import * as unipileController from './unipile.controller.js';
import * as stripeController from './stripe.controller.js';

const router = Router();

/**
 * POST /api/v1/webhooks/unipile
 * Unipile webhook endpoint (no auth required)
 */
router.post('/unipile', unipileController.handleUnipileWebhook);

/**
 * POST /api/v1/webhooks/stripe
 * Stripe webhook endpoint (no auth required)
 */
router.post('/stripe', stripeController.handleStripeWebhook);

export default router;
