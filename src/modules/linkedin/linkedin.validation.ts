import { z } from 'zod';

/**
 * LinkedIn/Unipile Integration Validation Schemas
 */

export const connectLinkedInSchema = z.object({
  body: z.object({
    username: z.string().email('Invalid email address'),
    password: z.string().min(6, 'Password must be at least 6 characters'),
  }),
});

export const disconnectAccountSchema = z.object({
  params: z.object({
    accountId: z.string().uuid('Invalid account ID'),
  }),
});

export const syncAccountSchema = z.object({
  body: z.object({
    linkedInAccountId: z.string().uuid('Invalid account ID'),
  }),
});

export type ConnectLinkedInInput = z.infer<typeof connectLinkedInSchema>['body'];
export type DisconnectAccountInput = z.infer<typeof disconnectAccountSchema>['params'];
export type SyncAccountInput = z.infer<typeof syncAccountSchema>['body'];
