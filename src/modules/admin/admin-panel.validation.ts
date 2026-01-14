import { z } from 'zod';

export const createUserSchema = z.object({
  email: z.string().email('Invalid email address'),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  phone: z.string().optional(),
  password: z.string().min(8, 'Password must be at least 8 characters').optional(),
  role: z.enum(['OWNER', 'ADMIN', 'OPERATOR']).default('OPERATOR'),
  tenantName: z.string().min(1, 'Tenant name is required').optional(),
  tenantId: z.string().optional(),
  sendSignupLink: z.boolean().default(false),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;
