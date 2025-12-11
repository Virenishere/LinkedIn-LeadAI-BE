// src/modules/billing/billing.routes.ts
import { Router } from 'express';
import { billingController } from './billing.controller.js';
import express from 'express';

const router = Router();

// Create checkout session - PUBLIC
router.post('/create-checkout-session', (req, res) =>
  billingController.createCheckoutSession(req, res),
);

// Stripe webhook - PUBLIC (Stripe calls this)
// IMPORTANT: This route needs raw body, not JSON parsed
router.post('/webhook', express.raw({ type: 'application/json' }), (req, res) =>
  billingController.handleWebhook(req, res),
);

// Get payment details - PUBLIC
router.get('/payment-details', (req, res) => billingController.getPaymentDetails(req, res));

// List payments - PUBLIC or add auth middleware
router.get('/payments', (req, res) => billingController.listPayments(req, res));

// Get payment by ID - PUBLIC or add auth middleware
router.get('/payments/:id', (req, res) => billingController.getPaymentById(req, res));

export default router;
