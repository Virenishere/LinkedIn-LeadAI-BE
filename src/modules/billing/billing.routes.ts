// src/modules/billing/billing.routes.ts
import { Router } from 'express';
import express from 'express';
import { billingController } from './billing.controller.js';

const router = Router();

// PLAN-BASED CHECKOUTS
router.post('/checkout', (req, res) => billingController.createCheckoutSession(req, res));

// STRIPE WEBHOOK (RAW BODY REQUIRED)
router.post('/webhook', express.raw({ type: 'application/json' }), (req, res) =>
  billingController.handleWebhook(req, res),
);

// PAYMENTS
router.get('/payment-details', (req, res) => billingController.getPaymentDetails(req, res));

router.get('/payments', (req, res) => billingController.listPayments(req, res));

router.get('/payments/:id', (req, res) => billingController.getPaymentById(req, res));

export default router;
