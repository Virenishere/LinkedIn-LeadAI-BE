// src/modules/billing/billing.controller.ts
import { Request, Response } from 'express';
import { billingService } from './billing.service.js';

export class BillingController {
  async createCheckoutSession(req: Request, res: Response) {
    try {
      const { priceId } = req.body;

      const sessionUrl = await billingService.createCheckoutSession(priceId);

      return res.json({ url: sessionUrl });
    } catch (error: any) {
      return res.status(500).json({
        message: 'Failed to create checkout session',
        error: error.message,
      });
    }
  }

  async verifyPayment(req: Request, res: Response) {
    try {
      const sessionId = req.query.session_id as string;

      const result = await billingService.verifyPayment(sessionId);

      return res.json(result);
    } catch (error: any) {
      return res.status(500).json({
        message: 'Failed to verify payment',
        error: error.message,
      });
    }
  }
}

export const billingController = new BillingController();
