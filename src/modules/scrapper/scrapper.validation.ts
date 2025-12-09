import { z } from 'zod';

/**
 * Scraper Validation Schemas
 */

export const startScrapingSchema = z.object({
  body: z.object({
    linkedInAccountId: z.string().uuid('Invalid LinkedIn account ID'),
    searchUrl: z.string().url().optional(),
    keywords: z.string().optional(),
    location: z.string().optional(),
    companySize: z.string().optional(),
    industry: z.string().optional(),
    limit: z.number().int().min(1).max(100).optional(),
    campaignId: z.string().uuid().optional(),
  }).refine((data) => data.keywords || data.searchUrl, {
    message: 'Either keywords or searchUrl is required',
  }),
});

export const getJobStatusSchema = z.object({
  params: z.object({
    jobId: z.string().min(1, 'Job ID is required'),
  }),
});

export const scrapingHistorySchema = z.object({
  query: z.object({
    limit: z.string().regex(/^\d+$/).optional(),
  }),
});

export const stopJobSchema = z.object({
  params: z.object({
    jobId: z.string().min(1, 'Job ID is required'),
  }),
});

export type StartScrapingInput = z.infer<typeof startScrapingSchema>['body'];
