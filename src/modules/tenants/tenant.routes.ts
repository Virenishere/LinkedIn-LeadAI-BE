// import { Router } from 'express';
// import { authMiddleware } from '../../middlewares/auth.middleware.js';
// import * as tenantController from './tentant.controller.js';

// const router = Router();

// // All routes require authentication
// router.use(authMiddleware());

// /**
//  * GET /api/v1/tenants/me
//  * Get current tenant details
//  */
// router.get('/me', tenantController.getTenant);

// /**
//  * PATCH /api/v1/tenants/me
//  * Update tenant settings
//  */
// router.patch('/me', tenantController.updateTenant);

// /**
//  * GET /api/v1/tenants/usage
//  * Get tenant usage statistics
//  */
// router.get('/usage', tenantController.getTenantUsage);

// /**
//  * PATCH /api/v1/tenants/limits
//  * Update tenant limits (owner only)
//  */
// router.patch('/limits', tenantController.updateLimits);

// export default router;
