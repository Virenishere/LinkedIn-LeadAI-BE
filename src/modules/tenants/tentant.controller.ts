// import { Request, Response } from 'express';
// import { tenantService } from './tenant.service.js';
// import { AuthRequest } from '../../middlewares/auth.middleware.js';

// /**
//  * Tenant Controller
//  * Handles tenant management requests
//  */

// /**
//  * GET /api/v1/tenants/me
//  * Get current tenant details
//  */
// export async function getTenant(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;

//     const tenant = await tenantService.getTenant(tenantId);

//     res.json({
//       success: true,
//       data: tenant,
//     });
//   } catch (error: any) {
//     console.error('Get tenant error:', error);
//     res.status(404).json({
//       error: 'Not Found',
//       message: error.message || 'Tenant not found',
//     });
//   }
// }

// /**
//  * PATCH /api/v1/tenants/me
//  * Update tenant settings
//  */
// export async function updateTenant(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;

//     const tenant = await tenantService.updateTenant(tenantId, req.body);

//     res.json({
//       success: true,
//       data: tenant,
//     });
//   } catch (error: any) {
//     console.error('Update tenant error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to update tenant',
//     });
//   }
// }

// /**
//  * GET /api/v1/tenants/usage
//  * Get tenant usage statistics
//  */
// export async function getTenantUsage(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;

//     const usage = await tenantService.getTenantUsage(tenantId);

//     res.json({
//       success: true,
//       data: usage,
//     });
//   } catch (error: any) {
//     console.error('Get tenant usage error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to get tenant usage',
//     });
//   }
// }

// /**
//  * PATCH /api/v1/tenants/limits
//  * Update tenant limits (admin only)
//  */
// export async function updateLimits(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { monthlyConnectionLimit, monthlyMessageLimit } = req.body;

//     // Only OWNER can update limits
//     if ((req as AuthRequest).user!.role !== 'OWNER') {
//       return res.status(403).json({
//         error: 'Forbidden',
//         message: 'Only tenant owner can update limits',
//       });
//     }

//     const tenant = await tenantService.updateLimits(tenantId, {
//       monthlyConnectionLimit,
//       monthlyMessageLimit,
//     });

//     res.json({
//       success: true,
//       data: tenant,
//     });
//   } catch (error: any) {
//     console.error('Update limits error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to update limits',
//     });
//   }
// }
