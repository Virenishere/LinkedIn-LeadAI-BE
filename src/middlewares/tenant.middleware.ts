import { Request, Response, NextFunction } from 'express';
import { AuthRequest } from './auth.middleware.js';

/**
 * Tenant Context Middleware
 * Ensures tenant context is available for all database queries
 * This middleware should be used AFTER authMiddleware
 */
export function tenantMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.user?.tenantId) {
    return res.status(403).json({
      error: 'Forbidden',
      message: 'Tenant context is required',
    });
  }

  // Tenant context is already available in req.user.tenantId
  // The service layer will use this to filter queries
  next();
}

/**
 * Extract tenant ID from authenticated request
 */
export function getTenantId(req: AuthRequest): string {
  if (!req.user?.tenantId) {
    throw new Error('Tenant context not found. Ensure authMiddleware is applied.');
  }
  return req.user.tenantId;
}

/**
 * Validate that a resource belongs to the current tenant
 */
export function validateTenantOwnership(resourceTenantId: string, req: AuthRequest): boolean {
  return resourceTenantId === req.user?.tenantId;
}
