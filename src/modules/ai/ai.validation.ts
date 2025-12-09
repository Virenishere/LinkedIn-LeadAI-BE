import { z } from 'zod';

/**
 * AI Service Validation Schemas
 */

export const analyzeProfileSchema = z.object({
  body: z.object({
    prospectId: z.string().uuid('Invalid prospect ID'),
  }),
});

export const generateMessageSchema = z.object({
  body: z.object({
    prospectId: z.string().uuid('Invalid prospect ID'),
    sequence: z.number().int().min(1).max(3, 'Sequence must be 1, 2, or 3'),
    tone: z.enum(['CASUAL', 'PROFESSIONAL', 'FRIENDLY']).optional(),
    previousMessages: z.array(z.string()).optional(),
  }),
});

export const analyzeReplySchema = z.object({
  body: z.object({
    replyText: z.string().min(1, 'Reply text is required'),
  }),
});

export const batchAnalyzeSchema = z.object({
  body: z.object({
    prospectIds: z.array(z.string().uuid()).min(1, 'At least one prospect ID is required'),
  }),
});

export type AnalyzeProfileInput = z.infer<typeof analyzeProfileSchema>['body'];
export type GenerateMessageInput = z.infer<typeof generateMessageSchema>['body'];
export type AnalyzeReplyInput = z.infer<typeof analyzeReplySchema>['body'];
export type BatchAnalyzeInput = z.infer<typeof batchAnalyzeSchema>['body'];
