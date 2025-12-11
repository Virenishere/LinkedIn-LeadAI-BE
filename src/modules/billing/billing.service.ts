// src/modules/billing/billing.service.ts
import Stripe from 'stripe';
import { prisma } from '../../db/prisma/client.js';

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
      const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
      if (!webhookSecret) {
        throw new Error('STRIPE_WEBHOOK_SECRET is not set');
      }

      const event = this.stripe.webhooks.constructEvent(payload, signature, webhookSecret);

      switch (event.type) {
        case 'checkout.session.completed':
          await this.handleCheckoutComplete(event.data.object);
          break;

        case 'payment_intent.succeeded':
          await this.handlePaymentSuccess(event.data.object);
          break;

        case 'payment_intent.payment_failed':
          await this.handlePaymentFailed(event.data.object);
          break;

        default:
          console.log(`Unhandled event type: ${event.type}`);
      }

      return { received: true };
    } catch (error: any) {
      console.error('Webhook error:', error);
      throw new Error(error.message || 'Webhook processing failed');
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
