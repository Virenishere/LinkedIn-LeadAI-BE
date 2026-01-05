import { Request, Response } from "express";
import { prisma } from "../../db/prisma/client.js";

export async function getProspects(req: Request, res: Response) {
  const tenantId = (req as any).user.tenantId;

  const prospects = await prisma.prospect.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
  });

  res.json({
    success: true,
    data: prospects,
  });
}





// import { Request, Response } from 'express';
// import { prospectService } from './prospect.service.js';
// import { AuthRequest } from '../../middlewares/auth.middleware.js';

// /**
//  * Prospect Controller
//  * Handles prospect management requests
//  */

// /**
//  * GET /api/v1/prospects
//  * List prospects with filters and pagination
//  * Query params: ?accountId=xxx&status=xxx&limit=50&page=1
//  */
// export async function listProspects(req: Request, res: Response) {
//   try {
//     const user = (req as AuthRequest).user;
//     if (!user || !user.tenantId) {
//       return res.status(401).json({
//         success: false,
//         message: 'Unauthorized',
//       });
//     }

//     const { accountId, status, campaignId, search, page, limit } = req.query;

//     // If accountId is provided, filter by linkedInAccountId
//     const filters: any = {};
//     if (status) filters.status = status;
//     if (campaignId) filters.campaignId = campaignId as string;
//     if (search) filters.search = search as string;
//     if (page) filters.page = parseInt(page as string) || 1;
//     if (limit) filters.limit = parseInt(limit as string) || 20;
    
//     // Get prospects for the tenant
//     const result = await prospectService.listProspects(user.tenantId, filters);

//     // If accountId filter is provided, filter results
//     let prospects = result.prospects;
//     if (accountId) {
//       prospects = prospects.filter((p: any) => p.linkedInAccountId === accountId);
//     }

//     res.json({
//       success: true,
//       data: prospects,
//       pagination: result.pagination,
//     });
//   } catch (error: any) {
//     console.error('List prospects error:', error);
//     res.status(500).json({
//       success: false,
//       message: error.message || 'Failed to list prospects',
//     });
//   }
// }

// /**
//  * GET /api/v1/prospects/:id
//  * Get single prospect
//  */
// export async function getProspect(req: Request, res: Response) {
//   try {
//     const user = (req as AuthRequest).user;
//     if (!user || !user.tenantId) {
//       return res.status(401).json({
//         success: false,
//         message: 'Unauthorized',
//       });
//     }

//     const { id } = req.params;
    
//     if (!id) {
//       return res.status(400).json({ 
//         success: false,
//         message: 'Prospect ID is required' 
//       });
//     }

//     const prospect = await prospectService.getProspect(id, user.tenantId);

//     res.json({
//       success: true,
//       data: prospect,
//     });
//   } catch (error: any) {
//     console.error('Get prospect error:', error);
//     res.status(404).json({
//       success: false,
//       message: error.message || 'Prospect not found',
//     });
//   }
// }

// /**
//  * POST /api/v1/prospects
//  * Create prospect manually
//  */
// export async function createProspect(req: Request, res: Response) {
//   try {
//     const user = (req as AuthRequest).user;
//     if (!user || !user.tenantId) {
//       return res.status(401).json({
//         success: false,
//         message: 'Unauthorized',
//       });
//     }

//     const { linkedInAccountId, ...prospectData } = req.body;

//     if (!linkedInAccountId) {
//       return res.status(400).json({
//         success: false,
//         message: 'linkedInAccountId is required',
//       });
//     }

//     const prospect = await prospectService.createProspect(user.tenantId, linkedInAccountId, prospectData);

//     res.status(201).json({
//       success: true,
//       data: prospect,
//     });
//   } catch (error: any) {
//     console.error('Create prospect error:', error);
//     res.status(500).json({
//       success: false,
//       message: error.message || 'Failed to create prospect',
//     });
//   }
// }

// /**
//  * PATCH /api/v1/prospects/:id
//  * Update prospect
//  */
// export async function updateProspect(req: Request, res: Response) {
//   try {
//     const user = (req as AuthRequest).user;
//     if (!user || !user.tenantId) {
//       return res.status(401).json({
//         success: false,
//         message: 'Unauthorized',
//       });
//     }

//     const { id } = req.params;
    
//     if (!id) {
//       return res.status(400).json({ 
//         success: false,
//         message: 'Prospect ID is required' 
//       });
//     }

//     const prospect = await prospectService.updateProspect(id, user.tenantId, req.body);

//     res.json({
//       success: true,
//       data: prospect,
//     });
//   } catch (error: any) {
//     console.error('Update prospect error:', error);
//     res.status(500).json({
//       success: false,
//       message: error.message || 'Failed to update prospect',
//     });
//   }
// }

// /**
//  * DELETE /api/v1/prospects/:id
//  * Delete prospect
//  */
// export async function deleteProspect(req: Request, res: Response) {
//   try {
//     const user = (req as AuthRequest).user;
//     if (!user || !user.tenantId) {
//       return res.status(401).json({
//         success: false,
//         message: 'Unauthorized',
//       });
//     }

//     const { id } = req.params;
    
//     if (!id) {
//       return res.status(400).json({ 
//         success: false,
//         message: 'Prospect ID is required' 
//       });
//     }

//     const result = await prospectService.deleteProspect(id, user.tenantId);

//     res.json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Delete prospect error:', error);
//     res.status(500).json({
//       success: false,
//       message: error.message || 'Failed to delete prospect',
//     });
//   }
// }

// /**
//  * POST /api/v1/prospects/:id/enrich
//  * Trigger AI enrichment
//  */
// export async function enrichProspect(req: Request, res: Response) {
//   try {
//     const user = (req as AuthRequest).user;
//     if (!user || !user.tenantId) {
//       return res.status(401).json({
//         success: false,
//         message: 'Unauthorized',
//       });
//     }

//     const { id } = req.params;
    
//     if (!id) {
//       return res.status(400).json({ 
//         success: false,
//         message: 'Prospect ID is required' 
//       });
//     }

//     const result = await prospectService.enrichProspect(id, user.tenantId);

//     res.status(202).json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Enrich prospect error:', error);
//     res.status(500).json({
//       success: false,
//       message: error.message || 'Failed to enrich prospect',
//     });
//   }
// }

// /**
//  * POST /api/v1/prospects/bulk-import
//  * Bulk import prospects
//  */
// export async function bulkImport(req: Request, res: Response) {
//   try {
//     const user = (req as AuthRequest).user;
//     if (!user || !user.tenantId) {
//       return res.status(401).json({
//         success: false,
//         message: 'Unauthorized',
//       });
//     }

//     const { linkedInAccountId, prospects } = req.body;

//     if (!linkedInAccountId || !prospects || !Array.isArray(prospects)) {
//       return res.status(400).json({
//         success: false,
//         message: 'linkedInAccountId and prospects (array) are required',
//       });
//     }

//     const result = await prospectService.bulkImport(user.tenantId, linkedInAccountId, prospects);

//     res.status(201).json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Bulk import error:', error);
//     res.status(500).json({
//       success: false,
//       message: error.message || 'Failed to bulk import prospects',
//     });
//   }
// }

// /**
//  * GET /api/v1/prospects/stats
//  * Get prospect statistics
//  */
// export async function getProspectStats(req: Request, res: Response) {
//   try {
//     const user = (req as AuthRequest).user;
//     if (!user || !user.tenantId) {
//       return res.status(401).json({
//         success: false,
//         message: 'Unauthorized',
//       });
//     }

//     const { campaignId } = req.query;

//     const stats = await prospectService.getProspectStats(user.tenantId, campaignId as string);

//     res.json({
//       success: true,
//       data: stats,
//     });
//   } catch (error: any) {
//     console.error('Get prospect stats error:', error);
//     res.status(500).json({
//       success: false,
//       message: error.message || 'Failed to get prospect stats',
//     });
//   }
// }
