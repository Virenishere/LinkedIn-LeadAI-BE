import { z } from 'zod';

/**
 * Connection Request Validation Schemas
 */

export const sendConnectionSchema = z.object({
  body: z.object({
    linkedInAccountId: z.string().uuid('Invalid LinkedIn account ID'),
    prospectId: z.string().uuid('Invalid prospect ID'),
    message: z.string().max(300).optional(),
  }),
});

export const bulkSendSchema = z.object({
  body: z.object({
    linkedInAccountId: z.string().uuid('Invalid LinkedIn account ID'),
    prospectIds: z
      .array(z.string().uuid())
      .min(1, 'At least one prospect ID is required')
      .max(50, 'Maximum 50 prospects per bulk request'),
    message: z.string().max(300).optional(),
  }),
});

export const syncAcceptedSchema = z.object({
  body: z.object({
    linkedInAccountId: z.string().uuid('Invalid LinkedIn account ID'),
  }),
});

export type SendConnectionInput = z.infer<typeof sendConnectionSchema>['body'];
export type BulkSendInput = z.infer<typeof bulkSendSchema>['body'];
export type SyncAcceptedInput = z.infer<typeof syncAcceptedSchema>['body'];
