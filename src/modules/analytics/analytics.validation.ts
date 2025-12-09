import { z } from 'zod';

/**
 * Analytics Validation Schemas
 */

export const dashboardQuerySchema = z.object({
  query: z.object({
    campaignId: z.string().uuid().optional(),
  }),
});

export const pipelineQuerySchema = z.object({
  query: z.object({
    campaignId: z.string().uuid().optional(),
  }),
});

export const timeSeriesQuerySchema = z.object({
  query: z.object({
    days: z.string().regex(/^\d+$/).optional(),
  }),
});

export const exportQuerySchema = z.object({
  query: z.object({
    campaignId: z.string().uuid().optional(),
  }),
});
