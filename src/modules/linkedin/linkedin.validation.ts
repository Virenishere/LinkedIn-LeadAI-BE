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

/**
 * Schema for generating Hosted Auth Wizard link
 * Note: This schema validates req.body directly (not wrapped in body)
 */
export const generateAuthLinkSchema = z.object({
  type: z.enum(['create', 'reconnect']).optional().default('create'),
  accountId: z.string().uuid('Invalid account ID').optional(),
});

/**
 * Schema for reconnecting an account
 * Note: This schema validates req.body directly (not wrapped in body)
 */
export const reconnectAccountSchema = z.object({
  accountId: z.string().uuid('Invalid account ID'),
});

/**
 * Schema for handling success callback from frontend
 */
export const handleSuccessCallbackSchema = z.object({
  account_id: z.string().min(1, 'Account ID is required'),
});

export type ConnectLinkedInInput = z.infer<typeof connectLinkedInSchema>['body'];
export type DisconnectAccountInput = z.infer<typeof disconnectAccountSchema>['params'];
export type SyncAccountInput = z.infer<typeof syncAccountSchema>['body'];
export type GenerateAuthLinkInput = z.infer<typeof generateAuthLinkSchema>;
export type ReconnectAccountInput = z.infer<typeof reconnectAccountSchema>;
export type HandleSuccessCallbackInput = z.infer<typeof handleSuccessCallbackSchema>;
