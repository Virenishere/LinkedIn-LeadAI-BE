// import { Request, Response } from 'express';
// import { connectionService } from './connection.service.js';
// import { AuthRequest } from '../../middlewares/auth.middleware.js';

// /**
//  * Connection Request Controller
//  */

// /**
//  * POST /api/v1/connections/send
//  */
// export async function sendConnectionRequest(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { linkedInAccountId, prospectId, message } = req.body;

//     if (!linkedInAccountId || !prospectId) {
//       return res.status(400).json({
//         error: 'Bad Request',
//         message: 'linkedInAccountId and prospectId are required',
//       });
//     }

//     const result = await connectionService.sendConnectionRequest(
//       tenantId,
//       linkedInAccountId,
//       prospectId,
//       message
//     );

//     res.status(202).json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Send connection request error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to send connection request',
//     });
//   }
// }

// /**
//  * POST /api/v1/connections/bulk-send
//  */
// export async function sendBulkConnections(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { linkedInAccountId, prospectIds, message } = req.body;

//     if (!linkedInAccountId || !prospectIds || !Array.isArray(prospectIds)) {
//       return res.status(400).json({
//         error: 'Bad Request',
//         message: 'linkedInAccountId and prospectIds (array) are required',
//       });
//     }

//     const results = await connectionService.sendBulkConnections(
//       tenantId,
//       linkedInAccountId,
//       prospectIds,
//       message
//     );

//     res.status(202).json({
//       success: true,
//       data: results,
//     });
//   } catch (error: any) {
//     console.error('Send bulk connections error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to send bulk connections',
//     });
//   }
// }

// /**
//  * GET /api/v1/connections/status
//  */
// export async function getConnectionStatus(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;

//     const status = await connectionService.getConnectionStatus(tenantId);

//     res.json({
//       success: true,
//       data: status,
//     });
//   } catch (error: any) {
//     console.error('Get connection status error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to get connection status',
//     });
//   }
// }

// /**
//  * POST /api/v1/connections/sync-accepted
//  */
// export async function syncAcceptedConnections(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { linkedInAccountId } = req.body;

//     if (!linkedInAccountId) {
//       return res.status(400).json({
//         error: 'Bad Request',
//         message: 'linkedInAccountId is required',
//       });
//     }

//     const result = await connectionService.syncAcceptedConnections(tenantId, linkedInAccountId);

//     res.json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Sync connections error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to sync connections',
//     });
//   }
// }
