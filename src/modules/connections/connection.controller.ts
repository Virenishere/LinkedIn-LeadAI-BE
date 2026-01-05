import { Request, Response } from 'express';
import { connectionService } from './connection.service.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';

/**
 * Connection Request Controller
 */

/**
 * POST /api/v1/connections/send
 */
export async function sendConnectionRequest(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized - user not found',
      });
    }

    const tenantId = user.tenantId;
    const { linkedInAccountId, prospectId, message } = req.body;

    if (!tenantId) {
      return res.status(400).json({
        success: false,
        message: 'Tenant ID is required. This endpoint requires a user account with a tenant.',
      });
    }

    if (!linkedInAccountId || !prospectId) {
      return res.status(400).json({
        success: false,
        message: 'linkedInAccountId and prospectId are required',
      });
    }

    const result = await connectionService.sendConnectionRequest(
      tenantId,
      linkedInAccountId,
      prospectId,
      message
    );

    res.status(202).json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('Send connection request error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to send connection request',
    });
  }
}

/**
 * POST /api/v1/connections/bulk
 */
export async function sendBulkConnections(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized - user not found',
      });
    }

    const tenantId = user.tenantId;
    const { accountId, prospectIds, message } = req.body;

    if (!tenantId) {
      return res.status(400).json({
        success: false,
        message: 'Tenant ID is required. This endpoint requires a user account with a tenant.',
      });
    }

    if (!accountId || !prospectIds || !Array.isArray(prospectIds)) {
      return res.status(400).json({
        success: false,
        message: 'accountId and prospectIds (array) are required',
      });
    }

    const results = await connectionService.sendBulkConnections(
      tenantId,
      accountId,
      prospectIds,
      message
    );

    res.status(202).json({
      success: true,
      data: results,
      message: `Scheduled ${prospectIds.length} connection requests`,
    });
  } catch (error: any) {
    console.error('Send bulk connections error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to send bulk connections',
    });
  }
}

/**
 * GET /api/v1/connections/stats
 * Query params: ?accountId=xxx (optional)
 */
export async function getConnectionStats(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized - user not found',
      });
    }

    const tenantId = user.tenantId;
    const accountId = req.query.accountId as string | undefined;

    if (!tenantId) {
      return res.status(400).json({
        success: false,
        message: 'Tenant ID is required. This endpoint requires a user account with a tenant.',
      });
    }

    const stats = await connectionService.getConnectionStats(tenantId, accountId);

    res.json({
      success: true,
      data: stats,
    });
  } catch (error: any) {
    console.error('Get connection stats error:', error);
    console.error('Error stack:', error.stack);
    
    // Safely log request params
    try {
      const user = (req as AuthRequest).user;
      const accountId = req.query.accountId as string | undefined;
      console.error('Request params:', { 
        userId: user?.id,
        tenantId: user?.tenantId,
        accountId 
      });
    } catch (logError) {
      console.error('Error logging request params:', logError);
    }
    
    // Check if it's a client error (account not found, validation, etc.)
    const isClientError = 
      error.message?.includes('not found') ||
      error.message?.includes('does not belong') ||
      error.message?.includes('required') ||
      error.message?.includes('invalid');

    const statusCode = isClientError ? 400 : 500;
    
    res.status(statusCode).json({
      success: false,
      message: error.message || 'Failed to get connection stats',
    });
  }
}

/**
 * GET /api/v1/connections/status (legacy)
 */
export async function getConnectionStatus(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized - user not found',
      });
    }

    const tenantId = user.tenantId;

    if (!tenantId) {
      return res.status(400).json({
        success: false,
        message: 'Tenant ID is required. This endpoint requires a user account with a tenant.',
      });
    }

    const status = await connectionService.getConnectionStatus(tenantId);

    res.json({
      success: true,
      data: status,
    });
  } catch (error: any) {
    console.error('Get connection status error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to get connection status',
    });
  }
}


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
