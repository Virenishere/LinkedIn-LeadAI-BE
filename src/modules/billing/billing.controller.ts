// ============================================
// FILE 1: src/modules/billing/billing.controller.ts
// ============================================
import { Request, Response } from 'express';
import { billingService } from './billing.service.js';
import { prisma } from '../../db/prisma/client.js';
import { generateInvoice } from './invoice.service.js';
import { sendInvoiceEmail } from './email.service.js';
import { userService } from '../auth/user/user.service.js';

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

      const email = paymentDetails.customerEmail;
      const amountTotal = paymentDetails.amountTotal;

      if (!email || amountTotal == null) {
        return res.status(400).json({
          success: false,
          message: 'Missing email or amount in payment details',
        });
      }

      // Generate PDF and CSV files
      const { pdfPath, csvPath, invoiceId } = await generateInvoice({
        sessionId: sessionId,
        email,
        amount: amountTotal,
        currency: 'usd',
      });

      // Save invoice to database
      const invoice = await prisma.invoice.create({
        data: {
          sessionId: sessionId,
          email,
          amount: amountTotal,
          currency: 'usd',
          pdfPath: pdfPath,
          csvPath: csvPath,
        },
      });

      // After invoice is created, ensure user+tenant exist and send signup link
      try {
        if (email) {
          console.log('📨 [billing.createInvoice] Sending signup link to paid user:', email);

          // This will create user+tenant if needed and send a 24h one-time signup link
          await userService.sendSignupLink(email);

          // Mark tenant subscription as active for this user (if tenant exists)
          const user = await prisma.user.findFirst({
            where: { email },
            select: { tenantId: true },
          });

          if (user?.tenantId) {
            await prisma.tenant.update({
              where: { id: user.tenantId },
              data: {
                subscriptionStatus: 'ACTIVE',
                // Adjust this to your actual plan name if needed
                subscriptionTier: 'PRO',
              },
            });
            console.log('✅ [billing.createInvoice] Tenant subscription marked as ACTIVE/PRO for email:', email);
          } else {
            console.warn('⚠️ [billing.createInvoice] No tenant found for user email when marking subscription active:', email);
          }
        } else {
          console.warn('⚠️ [billing.createInvoice] No customer email in paymentDetails, cannot send signup link');
        }
      } catch (signupErr: any) {
        // Do not fail invoice creation if signup email fails
        console.error('❌ [billing.createInvoice] Error while sending signup link / updating subscription:', signupErr);
      }

      // Send email to customer and admin (invoice)
      try {
        await sendInvoiceEmail({
          to: email,
          invoiceId: invoiceId,
          amount: amountTotal,
          currency: 'usd',
          pdfPath: pdfPath,
          isAdmin: false,
        });

        // Send notification to admin
        const adminEmail = process.env.ADMIN_EMAIL || 'admin@example.com';
        await sendInvoiceEmail({
          to: adminEmail,
          invoiceId: invoiceId,
          amount: amountTotal,
          currency: 'usd',
          pdfPath: pdfPath,
          isAdmin: true,
          customerEmail: email,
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
