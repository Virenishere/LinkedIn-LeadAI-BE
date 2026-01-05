/**
 * Stripe Configuration
 * Handles payment processing and subscription management
 * 
 * Note: Install stripe package: npm install stripe
 */

let stripeInstance: any = null;

/**
 * Get Stripe instance
 * Lazy initialization - only creates instance when needed
 */
export async function getStripe() {
  if (stripeInstance) {
    return stripeInstance;
  }

  try {
    const Stripe = (await import('stripe')).default;
    
    if (!process.env.STRIPE_SECRET_KEY) {
      if (process.env.NODE_ENV === 'development') {
        console.warn('⚠️ STRIPE_SECRET_KEY not set. Stripe features will be disabled.');
      }
      return null;
    }

    stripeInstance = new Stripe(process.env.STRIPE_SECRET_KEY, {
      apiVersion: '2024-12-18.acacia' as any,
      typescript: true,
    });

    return stripeInstance;
  } catch (error) {
    // Stripe not installed - that's okay for now
    if (process.env.NODE_ENV === 'development') {
      console.warn('⚠️ Stripe package not installed. Install with: npm install stripe');
      console.warn('   Stripe features will be disabled.');
    }
    return null;
  }
}

export const stripeConfig = {
  secretKey: process.env.STRIPE_SECRET_KEY || '',
  webhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
  publishableKey: process.env.STRIPE_PUBLISHABLE_KEY || '',
  
  // Subscription Plans
  priceIds: {
    free: process.env.STRIPE_PRICE_ID_FREE || '',
    pro: process.env.STRIPE_PRICE_ID_PRO || '',
    enterprise: process.env.STRIPE_PRICE_ID_ENTERPRISE || '',
  },
  
  // Plan Limits
  planLimits: {
    free: {
      monthlyConnections: 50,
      monthlyMessages: 200,
    },
    pro: {
      monthlyConnections: 300,
      monthlyMessages: 1000,
    },
    enterprise: {
      monthlyConnections: 1000,
      monthlyMessages: 5000,
    },
  },
  
  // Trial settings
  trialDays: parseInt(process.env.STRIPE_TRIAL_DAYS || '14', 10),
  
  // Webhook settings
  webhookTolerance: parseInt(process.env.STRIPE_WEBHOOK_TOLERANCE || '300', 10), // 5 minutes
  
  // Enabled flag (will be checked at runtime)
  get enabled() {
    return !!process.env.STRIPE_SECRET_KEY;
  },
};

export default { getStripe, stripeConfig };
