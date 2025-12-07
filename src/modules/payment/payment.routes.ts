import { Router } from 'express';
import { paymentController } from './payment.controller.js';

const router = Router();

// Create checkout session
router.post('/create-checkout-session', (req, res) =>
  paymentController.createCheckoutSession(req, res),
);

// Verify payment (NEW)
router.get('/verify', (req, res) => paymentController.verifyPayment(req, res));

export default router;
