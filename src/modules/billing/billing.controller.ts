// ============================================
// FILE 1: src/modules/billing/billing.controller.ts
// ============================================
import { Request, Response } from 'express';
import { billingService } from './billing.service.js';
import { prisma } from '../../db/prisma/client.js';
import { generateInvoice } from './invoice.service.js';
import { sendInvoiceEmail } from './email.service.js';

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

  async createInvoice(req: Request, res: Response) {
    try {
      const { sessionId } = req.body;

      if (!sessionId || typeof sessionId !== 'string') {
        return res.status(400).json({ message: 'sessionId is required' });
      }

      // Get payment details from Stripe session
      const paymentDetails = await billingService.getPaymentDetails(sessionId);

      if (paymentDetails.paymentStatus !== 'paid') {
        return res.status(400).json({
          message: 'Cannot create invoice for unpaid session',
        });
      }

      // Check if invoice already exists for this session
      const existingInvoice = await prisma.invoice.findFirst({
        where: { sessionId },
      });

      if (existingInvoice) {
        return res.json({
          success: true,
          invoiceId: existingInvoice.id,
          message: 'Invoice already exists',
          alreadyExists: true,
        });
      }

      // Generate PDF and CSV files
      const { pdfPath, csvPath, invoiceId } = await generateInvoice({
        sessionId: sessionId,
        email: paymentDetails.customerEmail,
        amount: paymentDetails.amountTotal,
        currency: 'usd',
      });

      // Save invoice to database
      const invoice = await prisma.invoice.create({
        data: {
          sessionId: sessionId,
          email: paymentDetails.customerEmail,
          amount: paymentDetails.amountTotal,
          currency: 'usd',
          pdfPath: pdfPath,
          csvPath: csvPath,
        },
      });

      // Send email to customer and admin
      try {
        await sendInvoiceEmail({
          to: paymentDetails.customerEmail,
          invoiceId: invoiceId,
          amount: paymentDetails.amountTotal,
          currency: 'usd',
          pdfPath: pdfPath,
          isAdmin: false,
        });

        // Send notification to admin
        const adminEmail = process.env.ADMIN_EMAIL || 'admin@travelgrowth.ai';
        await sendInvoiceEmail({
          to: adminEmail,
          invoiceId: invoiceId,
          amount: paymentDetails.amountTotal,
          currency: 'usd',
          pdfPath: pdfPath,
          isAdmin: true,
          customerEmail: paymentDetails.customerEmail,
        });

        console.log('✅ Invoice emails sent successfully');
      } catch (emailError) {
        console.error('❌ Error sending invoice emails:', emailError);
        // Don't fail the entire request if email fails
      }

      return res.json({
        success: true,
        invoiceId: invoice.id,
        message: 'Invoice created successfully',
        alreadyExists: false,
      });
    } catch (error: any) {
      console.error('Error creating invoice:', error);
      return res.status(500).json({
        message: 'Failed to create invoice',
        error: error.message,
      });
    }
  }

  // Get invoice by session ID (for frontend to check if invoice exists)
  async getInvoiceBySession(req: Request, res: Response) {
    try {
      const sessionId = req.query.session_id;

      if (!sessionId || typeof sessionId !== 'string') {
        return res.status(400).json({ message: 'session_id is required' });
      }

      const invoice = await prisma.invoice.findFirst({
        where: { sessionId },
      });

      if (!invoice) {
        return res.status(404).json({ message: 'Invoice not found' });
      }

      return res.json({ invoice });
    } catch (error: any) {
      return res.status(500).json({
        message: 'Failed to get invoice',
        error: error.message,
      });
    }
  }
}

export const billingController = new BillingController();
