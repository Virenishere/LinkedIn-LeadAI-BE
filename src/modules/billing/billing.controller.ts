// src/modules/billing/billing.controller.ts
import { Request, Response } from 'express';
import { billingService } from './billing.service.js';

export class BillingController {
  async createCheckoutSession(req: Request, res: Response) {
    try {
      const { amount, email } = req.body;

      if (!amount || amount <= 0) {
        return res.status(400).json({ message: 'Invalid amount' });
      }

      const sessionUrl = await billingService.createCheckoutSession(amount, email);
      return res.json({ url: sessionUrl });
    } catch (error: any) {
      console.error('Checkout error:', error);
      return res.status(500).json({
        message: 'Failed to create checkout session',
        error: error.message,
      });
    }
  }

  async handleWebhook(req: Request, res: Response) {
    try {
      const signature = req.headers['stripe-signature'];

      if (!signature) {
        return res.status(400).json({ message: 'No signature' });
      }

      const result = await billingService.handleWebhook(signature as string, req.body);

      return res.json(result);
    } catch (error: any) {
      console.error('Webhook error:', error);
      return res.status(400).json({
        message: 'Webhook error',
        error: error.message,
      });
    }
  }

  async getPaymentDetails(req: Request, res: Response) {
    try {
      const sessionId = req.query.session_id;

      if (!sessionId || typeof sessionId !== 'string') {
        return res.status(400).json({ message: 'session_id is required' });
      }

      const result = await billingService.getPaymentDetails(sessionId);
      return res.json(result);
    } catch (error: any) {
      return res.status(500).json({
        message: 'Failed to get payment details',
        error: error.message,
      });
    }
  }

  async listPayments(req: Request, res: Response) {
    try {
      const email = req.query.email as string | undefined;
      const payments = await billingService.listPayments(email);
      return res.json({ payments });
    } catch (error: any) {
      return res.status(500).json({
        message: 'Failed to list payments',
        error: error.message,
      });
    }
  }

  async getPaymentById(req: Request, res: Response) {
    try {
      const { id } = req.params;

      if (!id) {
        return res.status(400).json({ message: 'Payment ID is required' });
      }

      const payment = await billingService.getPaymentById(id);

      if (!payment) {
        return res.status(404).json({ message: 'Payment not found' });
      }

      return res.json({ payment });
    } catch (error: any) {
      return res.status(500).json({
        message: 'Failed to get payment',
        error: error.message,
      });
    }
  }
}

export const billingController = new BillingController();
