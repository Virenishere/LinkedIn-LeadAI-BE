import { z } from 'zod';

/**
 * Prospect Validation Schemas
 */

export const createProspectSchema = z.object({
  body: z.object({
    linkedInAccountId: z.string().uuid('Invalid LinkedIn account ID'),
    firstName: z.string().min(1, 'First name is required'),
    lastName: z.string().min(1, 'Last name is required'),
    linkedInUrl: z.string().url('Invalid LinkedIn URL'),
    linkedInId: z.string().optional(),
    headline: z.string().optional(),
    location: z.string().optional(),
    company: z.string().optional(),
    position: z.string().optional(),
    avatarUrl: z.string().url().optional(),
    campaignId: z.string().uuid().optional(),
    tags: z.array(z.string()).optional(),
    notes: z.string().optional(),
  }),
});

export const updateProspectSchema = z.object({
  body: z.object({
    firstName: z.string().min(1).optional(),
    lastName: z.string().min(1).optional(),
    headline: z.string().optional(),
    location: z.string().optional(),
    company: z.string().optional(),
    position: z.string().optional(),
    avatarUrl: z.string().url().optional(),
    status: z.enum([
      'SCRAPED',
      'ENRICHED',
      'CONNECTION_PENDING',
      'CONNECTED',
      'MESSAGE_1_SENT',
      'MESSAGE_2_SENT',
      'MESSAGE_3_SENT',
      'REPLIED',
      'NOT_INTERESTED',
      'BOUNCED',
    ]).optional(),
    tags: z.array(z.string()).optional(),
    notes: z.string().optional(),
  }),
});

export const bulkImportSchema = z.object({
  body: z.object({
    linkedInAccountId: z.string().uuid('Invalid LinkedIn account ID'),
    prospects: z.array(
      z.object({
        firstName: z.string().min(1),
        lastName: z.string().min(1),
        linkedInUrl: z.string().url(),
        company: z.string().optional(),
        position: z.string().optional(),
        headline: z.string().optional(),
        location: z.string().optional(),
      })
    ).min(1, 'At least one prospect is required'),
  }),
});

export const listProspectsQuerySchema = z.object({
  query: z.object({
    status: z.enum([
      'SCRAPED',
      'ENRICHED',
      'CONNECTION_PENDING',
      'CONNECTED',
      'MESSAGE_1_SENT',
      'MESSAGE_2_SENT',
      'MESSAGE_3_SENT',
      'REPLIED',
      'NOT_INTERESTED',
      'BOUNCED',
    ]).optional(),
    campaignId: z.string().uuid().optional(),
    search: z.string().optional(),
    page: z.string().regex(/^\d+$/).optional(),
    limit: z.string().regex(/^\d+$/).optional(),
  }),
});

export type CreateProspectInput = z.infer<typeof createProspectSchema>['body'];
export type UpdateProspectInput = z.infer<typeof updateProspectSchema>['body'];
export type BulkImportInput = z.infer<typeof bulkImportSchema>['body'];
