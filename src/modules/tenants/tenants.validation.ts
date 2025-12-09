import { z } from 'zod';

/**
 * Tenant Validation Schemas
 */

export const updateTenantSchema = z.object({
  body: z.object({
    name: z.string().min(1).optional(),
  }),
});

export const updateLimitsSchema = z.object({
  body: z.object({
    monthlyConnectionLimit: z.number().int().min(0).optional(),
    monthlyMessageLimit: z.number().int().min(0).optional(),
  }),
});

export type UpdateTenantInput = z.infer<typeof updateTenantSchema>['body'];
export type UpdateLimitsInput = z.infer<typeof updateLimitsSchema>['body'];
