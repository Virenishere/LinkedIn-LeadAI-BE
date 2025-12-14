// src/modules/billing/billing.service.ts
import Stripe from 'stripe';
import { prisma } from '../../db/prisma/client.js';
import { generateInvoice } from './invoice.service.js';
import { sendInvoiceEmail } from './email.service.js';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

class BillingService {
  private stripe: Stripe;

  constructor() {
    const secretKey = process.env.STRIPE_SECRET_KEY;
    if (!secretKey) {
      throw new Error('STRIPE_SECRET_KEY is not set');
    }

    this.stripe = new Stripe(secretKey, {
      apiVersion: '2025-11-17.clover',
    });
  }

  async createCheckoutSession(amount: number, email?: string) {
    try {
      const session = await this.stripe.checkout.sessions.create({
        mode: 'payment',
        // Include ONLY if email exists
        ...(email ? { customer_email: email } : {}),

        line_items: [
          {
            price_data: {
              currency: 'usd',
              product_data: {
                name: 'Subscription Plan',
                description: 'Premium access to platform',
              },
              unit_amount: amount, // in cents
            },
            quantity: 1,
          },
        ],

        success_url: `${process.env.CLIENT_URL}/billing/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${process.env.CLIENT_URL}/billing/cancel`,
      });

      return session.url;
    } catch (error: any) {
      console.error('Stripe checkout error:', error);
      throw new Error(error.message || 'Stripe checkout failed');
    }
  }

  async handleWebhook(signature: string, payload: Buffer) {
    try {
      console.log('🔥 Stripe webhook received');

      const event = stripe.webhooks.constructEvent(
        payload,
        signature,
        process.env.STRIPE_WEBHOOK_SECRET!,
      );

      console.log('👉 Event type:', event.type);

      if (event.type !== 'checkout.session.completed') {
        return { ignored: true };
      }

      const session = event.data.object as Stripe.Checkout.Session;

      console.log('💳 Session ID:', session.id);
      console.log('💰 Payment status:', session.payment_status);
      console.log('📧 Customer email:', session.customer_details?.email);

      if (session.payment_status !== 'paid') {
        console.log('⚠️ Payment not paid yet');
        return { ok: true };
      }

      // Prevent duplicate invoices
      const existing = await prisma.invoice.findUnique({
        where: { sessionId: session.id },
      });

      if (existing) {
        console.log('♻️ Invoice already exists, skipping');
        return { ok: true };
      }

      // 1️⃣ Generate invoice
      let invoiceFiles;
      try {
        invoiceFiles = await generateInvoice({
          sessionId: session.id,
          email: session.customer_details!.email!,
          amount: session.amount_total!,
          currency: session.currency!,
        });
        console.log('📄 Invoice generated:', invoiceFiles.pdfPath);
      } catch (err) {
        console.error('❌ Invoice generation failed:', err);
        return { ok: true };
      }

      // 2️⃣ Save invoice
      try {
        await prisma.invoice.create({
          data: {
            sessionId: session.id,
            email: session.customer_details!.email!,
            amount: session.amount_total!,
            currency: session.currency!,
            pdfPath: invoiceFiles.pdfPath,
            csvPath: invoiceFiles.csvPath,
          },
        });
        console.log('💾 Invoice saved to DB');
      } catch (err) {
        console.error('❌ DB save failed:', err);
        return { ok: true };
      }

      // 3️⃣ Client email
      try {
        console.log('📨 Sending email to client...');
        await sendInvoiceEmail(
          session.customer_details!.email!,
          'Your Payment Invoice',
          '<p>Thank you for your payment. Invoice attached.</p>',
          invoiceFiles.pdfPath,
        );
        console.log('✅ Client email sent');
      } catch (err) {
        console.error('❌ Client email failed:', err);
      }

      // 4️⃣ Admin email
      try {
        console.log('📨 Sending email to admin...');
        await sendInvoiceEmail(
          'admin@example.com',
          'New Payment Received',
          `<p>New payment from ${session.customer_details!.email}</p>`,
          invoiceFiles.pdfPath,
        );
        console.log('✅ Admin email sent');
      } catch (err) {
        console.error('❌ Admin email failed:', err);
      }

      console.log('🎉 Webhook completed successfully');
      return { received: true };
    } catch (err) {
      console.error('🚨 Webhook fatal error:', err);
      // IMPORTANT: still return 200 so Stripe doesn't retry forever
      return { received: true };
    }
  }

  private async handleCheckoutComplete(session: any) {
    const email = session.customer_details?.email;
    const amount = session.amount_total;
    const sessionId = session.id;

    await prisma.payment.create({
      data: {
        stripeSessionId: sessionId,
        email: email || 'unknown',
        amount: amount,
        status: 'COMPLETED',
        metadata: session,
      },
    });

    console.log(`Payment completed for ${email}: $${amount / 100}`);
  }

  private async handlePaymentSuccess(paymentIntent: any) {
    console.log('Payment succeeded:', paymentIntent.id);

    await prisma.payment.updateMany({
      where: { stripeSessionId: paymentIntent.id },
      data: { status: 'SUCCEEDED' },
    });
  }

  private async handlePaymentFailed(paymentIntent: any) {
    console.log('Payment failed:', paymentIntent.id);

    await prisma.payment.updateMany({
      where: { stripeSessionId: paymentIntent.id },
      data: { status: 'FAILED' },
    });
  }

  async getPaymentDetails(sessionId: string) {
    if (!sessionId) throw new Error('session_id is required');

    const session = await this.stripe.checkout.sessions.retrieve(sessionId);

    return {
      sessionId: session.id,
      paymentStatus: session.payment_status,
      status: session.status,
      customerEmail: session.customer_details?.email,
      amountTotal: session.amount_total,
      currency: session.currency,
      created: session.created,
    };
  }

  async listPayments(email?: string) {
    const where = email ? { email } : {};

    return await prisma.payment.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });
  }

  async getPaymentById(id: string) {
    return await prisma.payment.findUnique({ where: { id } });
  }
}

export const billingService = new BillingService();
