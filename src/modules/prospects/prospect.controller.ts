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
//  */
// export async function listProspects(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { status, campaignId, search, page, limit } = req.query;

//     const filters: any = {};
//     if (status) filters.status = status;
//     if (campaignId) filters.campaignId = campaignId as string;
//     if (search) filters.search = search as string;
//     if (page) filters.page = parseInt(page as string);
//     if (limit) filters.limit = parseInt(limit as string);
    
//     const result = await prospectService.listProspects(tenantId, filters);

//     res.json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('List prospects error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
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
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { id } = req.params;
    
//     if (!id) {
//       return res.status(400).json({ error: 'Bad Request', message: 'Prospect ID is required' });
//     }

//     const prospect = await prospectService.getProspect(id, tenantId);

//     res.json({
//       success: true,
//       data: prospect,
//     });
//   } catch (error: any) {
//     console.error('Get prospect error:', error);
//     res.status(404).json({
//       error: 'Not Found',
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
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { linkedInAccountId, ...prospectData } = req.body;

//     if (!linkedInAccountId) {
//       return res.status(400).json({
//         error: 'Bad Request',
//         message: 'linkedInAccountId is required',
//       });
//     }

//     const prospect = await prospectService.createProspect(tenantId, linkedInAccountId, prospectData);

//     res.status(201).json({
//       success: true,
//       data: prospect,
//     });
//   } catch (error: any) {
//     console.error('Create prospect error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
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
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { id } = req.params;
    
//     if (!id) {
//       return res.status(400).json({ error: 'Bad Request', message: 'Prospect ID is required' });
//     }

//     const prospect = await prospectService.updateProspect(id, tenantId, req.body);

//     res.json({
//       success: true,
//       data: prospect,
//     });
//   } catch (error: any) {
//     console.error('Update prospect error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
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
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { id } = req.params;
    
//     if (!id) {
//       return res.status(400).json({ error: 'Bad Request', message: 'Prospect ID is required' });
//     }

//     const result = await prospectService.deleteProspect(id, tenantId);

//     res.json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Delete prospect error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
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
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { id } = req.params;
    
//     if (!id) {
//       return res.status(400).json({ error: 'Bad Request', message: 'Prospect ID is required' });
//     }

//     const result = await prospectService.enrichProspect(id, tenantId);

//     res.status(202).json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Enrich prospect error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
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
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { linkedInAccountId, prospects } = req.body;

//     if (!linkedInAccountId || !prospects || !Array.isArray(prospects)) {
//       return res.status(400).json({
//         error: 'Bad Request',
//         message: 'linkedInAccountId and prospects (array) are required',
//       });
//     }

//     const result = await prospectService.bulkImport(tenantId, linkedInAccountId, prospects);

//     res.status(201).json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Bulk import error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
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
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { campaignId } = req.query;

//     const stats = await prospectService.getProspectStats(tenantId, campaignId as string);

//     res.json({
//       success: true,
//       data: stats,
//     });
//   } catch (error: any) {
//     console.error('Get prospect stats error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to get prospect stats',
//     });
//   }
// }
