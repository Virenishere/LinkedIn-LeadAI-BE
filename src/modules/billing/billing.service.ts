// src/modules/billing/billing.service.ts
import Stripe from 'stripe';

class BillingService {
  private stripe: Stripe;

  constructor() {
    this.stripe = new Stripe(process.env.STRIPE_SECRET_KEY as string);
  }

  async createCheckoutSession(priceId: string) {
    if (!priceId) throw new Error('priceId is required');

    const session = await this.stripe.checkout.sessions.create({
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${process.env.API_BASE_URL}/billing/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.API_BASE_URL}/billing/cancel`,
    });

    return session.url;
  }

  async verifyPayment(sessionId: string) {
    if (!sessionId) throw new Error('session_id is required');

    const session = await this.stripe.checkout.sessions.retrieve(sessionId, {
      expand: ['subscription'],
    });

    return {
      sessionId: session.id,
      paymentStatus: session.payment_status,
      status: session.status,
      customerEmail: session.customer_details?.email,
      subscriptionId:
        typeof session.subscription === 'string' ? session.subscription : session.subscription?.id,
      raw: session,
    };
  }
}

export const billingService = new BillingService();
