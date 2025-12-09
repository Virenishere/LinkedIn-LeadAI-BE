import { z } from 'zod';

/**
 * Sequencer Validation Schemas
 */

export const startSequenceSchema = z.object({
  body: z.object({
    prospectId: z.string().uuid('Invalid prospect ID'),
    campaignId: z.string().uuid().optional(),
    useAI: z.boolean().optional(),
    tone: z.enum(['CASUAL', 'PROFESSIONAL', 'FRIENDLY']).optional(),
  }),
});

export const pauseSequenceSchema = z.object({
  body: z.object({
    prospectId: z.string().uuid('Invalid prospect ID'),
  }),
});

export const resumeSequenceSchema = z.object({
  body: z.object({
    prospectId: z.string().uuid('Invalid prospect ID'),
  }),
});

export const getSequenceStatusSchema = z.object({
  params: z.object({
    prospectId: z.string().uuid('Invalid prospect ID'),
  }),
});

export type StartSequenceInput = z.infer<typeof startSequenceSchema>['body'];
export type PauseSequenceInput = z.infer<typeof pauseSequenceSchema>['body'];
export type ResumeSequenceInput = z.infer<typeof resumeSequenceSchema>['body'];
