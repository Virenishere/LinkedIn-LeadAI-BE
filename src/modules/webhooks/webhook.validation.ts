import { z } from 'zod';

/**
 * Webhook Validation Schemas
 */

export const unipileWebhookSchema = z.object({
  body: z.object({
    type: z.string(),
    account_id: z.string(),
    provider: z.string().optional(),
    object: z.any(),
    timestamp: z.string().optional(),
  }),
});

// Stripe webhooks are validated by Stripe SDK signature verification
// No Zod schema needed
