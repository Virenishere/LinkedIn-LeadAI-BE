import { Request, Response } from 'express';
import Stripe from 'stripe';

export class PaymentController {
  private stripe: Stripe;

  constructor() {
    this.stripe = new Stripe(process.env.STRIPE_SECRET_KEY as string);
  }

  // Create Stripe Checkout Session
  createCheckoutSession = async (req: Request, res: Response) => {
    try {
      const { priceId } = req.body;

      if (!priceId) {
        return res.status(400).json({ message: 'priceId is required' });
      }

      const session = await this.stripe.checkout.sessions.create({
        mode: 'subscription',
        line_items: [{ price: priceId, quantity: 1 }],
        success_url: `${process.env.API_BASE_URL}/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${process.env.API_BASE_URL}/cancel`,
      });

      return res.json({ url: session.url });
    } catch (error: any) {
      console.error('Stripe error:', error);
      return res.status(500).json({
        message: 'Failed to create checkout session',
        error: error.message,
      });
    }
  };
  verifyPayment = async (req: Request, res: Response) => {
    try {
      const sessionId = req.query.session_id as string;

      if (!sessionId) {
        return res.status(400).json({ message: 'session_id is required' });
      }

      // Fetch checkout session from Stripe
      const session = await this.stripe.checkout.sessions.retrieve(sessionId, {
        expand: ['subscription'],
      });

      return res.status(200).json({
        sessionId: session.id,
        paymentStatus: session.payment_status,
        status: session.status,
        customerEmail: session.customer_details?.email,
        subscriptionId:
          session.subscription && typeof session.subscription !== 'string'
            ? session.subscription.id
            : session.subscription,
        raw: session,
      });
    } catch (error: any) {
      console.error('Verify Payment Error:', error.message);
      return res.status(500).json({ message: 'Failed to verify payment', error: error.message });
    }
  };
}

export const paymentController = new PaymentController();
