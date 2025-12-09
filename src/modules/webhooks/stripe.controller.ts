import { Request, Response } from 'express';
import Stripe from 'stripe';
import { getStripe } from '../../config/stripe.js';
import { prisma } from '../../db/prisma/client.js';

/**
 * Stripe Webhook Controller
 * Handles incoming webhooks from Stripe
 */

const endpointSecret = process.env.STRIPE_WEBHOOK_SECRET;

/**
 * POST /api/v1/webhooks/stripe
 * Handle Stripe webhook events
 */
export async function handleStripeWebhook(req: Request, res: Response) {
  const sig = req.headers['stripe-signature'];

  if (!sig || !endpointSecret) {
    return res.status(400).json({
      error: 'Missing stripe signature or webhook secret',
    });
  }

  let event: Stripe.Event;

  try {
    const stripe = await getStripe();
    if (!stripe) {
      return res.status(500).json({ error: 'Stripe not configured' });
    }
    
    // Verify webhook signature
    event = stripe.webhooks.constructEvent(req.body, sig, endpointSecret);
  } catch (err: any) {
    console.error('[Stripe Webhook] Signature verification failed:', err.message);
    return res.status(400).json({
      error: `Webhook signature verification failed: ${err.message}`,
    });
  }

  console.log('[Stripe Webhook] Received event:', event.type);

  try {
    // Handle different event types
    switch (event.type) {
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
        await handleSubscriptionUpdate(event.data.object as Stripe.Subscription);
        break;

      case 'customer.subscription.deleted':
        await handleSubscriptionDeleted(event.data.object as Stripe.Subscription);
        break;

      case 'invoice.payment_succeeded':
        await handleInvoicePaymentSucceeded(event.data.object as Stripe.Invoice);
        break;

      case 'invoice.payment_failed':
        await handleInvoicePaymentFailed(event.data.object as Stripe.Invoice);
        break;

      default:
        console.log(`[Stripe Webhook] Unhandled event type: ${event.type}`);
    }

    // Store webhook event
    await prisma.webhookEvent.create({
      data: {
        source: 'STRIPE',
        type: event.type,
        payload: event as any,
        processed: true,
        processedAt: new Date(),
      },
    });

    res.json({ received: true });
  } catch (error: any) {
    console.error('[Stripe Webhook] Processing error:', error);

    // Store failed webhook
    await prisma.webhookEvent.create({
      data: {
        source: 'STRIPE',
        type: event.type,
        payload: event as any,
        processed: true,
        processedAt: new Date(),
        errorMessage: error.message,
      },
    });

    res.status(500).json({
      error: 'Webhook processing failed',
    });
  }
}

/**
 * Handle subscription created/updated
 */
async function handleSubscriptionUpdate(subscription: Stripe.Subscription) {
  const customerId = subscription.customer as string;

  // Find tenant by Stripe customer ID
  const tenant = await prisma.tenant.findUnique({
    where: { stripeCustomerId: customerId },
  });

  if (!tenant) {
    console.error('[Stripe] Tenant not found for customer:', customerId);
    return;
  }

  // Update tenant subscription
  await prisma.tenant.update({
    where: { id: tenant.id },
    data: {
      stripeSubscriptionId: subscription.id,
      subscriptionStatus: mapStripeStatus(subscription.status),
      subscriptionTier: subscription.items.data[0]?.price.lookup_key || 'FREE',
    },
  });

  console.log('[Stripe] Subscription updated for tenant:', tenant.id);
}

/**
 * Handle subscription deleted
 */
async function handleSubscriptionDeleted(subscription: Stripe.Subscription) {
  const customerId = subscription.customer as string;

  const tenant = await prisma.tenant.findUnique({
    where: { stripeCustomerId: customerId },
  });

  if (!tenant) {
    return;
  }

  await prisma.tenant.update({
    where: { id: tenant.id },
    data: {
      subscriptionStatus: 'CANCELED',
      subscriptionTier: 'FREE',
    },
  });

  console.log('[Stripe] Subscription cancelled for tenant:', tenant.id);
}

/**
 * Handle invoice payment succeeded
 */
async function handleInvoicePaymentSucceeded(invoice: Stripe.Invoice) {
  const customerId = invoice.customer as string;

  const tenant = await prisma.tenant.findUnique({
    where: { stripeCustomerId: customerId },
  });

  if (!tenant) {
    return;
  }

  await prisma.tenant.update({
    where: { id: tenant.id },
    data: {
      subscriptionStatus: 'ACTIVE',
    },
  });

  console.log('[Stripe] Payment succeeded for tenant:', tenant.id);
}

/**
 * Handle invoice payment failed
 */
async function handleInvoicePaymentFailed(invoice: Stripe.Invoice) {
  const customerId = invoice.customer as string;

  const tenant = await prisma.tenant.findUnique({
    where: { stripeCustomerId: customerId },
  });

  if (!tenant) {
    return;
  }

  await prisma.tenant.update({
    where: { id: tenant.id },
    data: {
      subscriptionStatus: 'PAST_DUE',
    },
  });

  console.log('[Stripe] Payment failed for tenant:', tenant.id);
  // TODO: Send email notification to tenant
}

/**
 * Map Stripe subscription status to app status
 */
function mapStripeStatus(stripeStatus: Stripe.Subscription.Status): 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELED' | 'UNPAID' {
  switch (stripeStatus) {
    case 'trialing':
      return 'TRIALING';
    case 'active':
      return 'ACTIVE';
    case 'past_due':
      return 'PAST_DUE';
    case 'canceled':
    case 'unpaid':
      return 'CANCELED';
    default:
      return 'ACTIVE';
  }
}
