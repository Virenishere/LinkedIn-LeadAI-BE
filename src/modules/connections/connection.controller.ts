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


/**
 * POST /api/v1/connections/generate-message/:prospectId
 * Generate AI-powered connection request message
 */
export async function generateConnectionRequestMessage(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized - user not found',
      });
    }

    const tenantId = user.tenantId;
    const prospectId = req.params.prospectId;

    if (!tenantId) {
      return res.status(400).json({
        success: false,
        message: 'Tenant ID is required',
      });
    }

    const result = await connectionService.generateConnectionRequestMessage(
      tenantId,
      prospectId
    );

    res.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('Generate connection request message error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to generate connection request message',
    });
  }
}

/**
 * PUT /api/v1/connections/message/:prospectId
 * Update connection request message
 */
export async function updateConnectionRequestMessage(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized - user not found',
      });
    }

    const tenantId = user.tenantId;
    const prospectId = req.params.prospectId;
    const { message } = req.body;

    if (!tenantId) {
      return res.status(400).json({
        success: false,
        message: 'Tenant ID is required',
      });
    }

    if (!message || typeof message !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Message is required',
      });
    }

    if (message.length > 300) {
      return res.status(400).json({
        success: false,
        message: 'Connection request message cannot exceed 300 characters',
      });
    }

    const result = await connectionService.updateConnectionRequestMessage(
      tenantId,
      prospectId,
      message
    );

    res.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('Update connection request message error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to update connection request message',
    });
  }
}

/**
 * POST /api/v1/connections/sync
 * Step 5: Manual trigger for syncing accepted connections
 * 
 * What It Does:
 * Checks Unipile for newly accepted connections and updates their status in the database.
 * Can be triggered manually or after connection requests are sent.
 * 
 * Request Body:
 * - linkedInAccountId (optional): Specific account to sync. If not provided, syncs all accounts.
 */
export async function syncAcceptedConnections(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized - user not found',
      });
    }

    const tenantId = user.tenantId;
    const { linkedInAccountId } = req.body;

    if (!tenantId) {
      return res.status(400).json({
        success: false,
        message: 'Tenant ID is required',
      });
    }

    console.log(`[Step 5] 🚀 Manual sync triggered for tenant: ${tenantId}`);

    // If specific account provided, sync just that one
    if (linkedInAccountId) {
      const result = await connectionService.syncAcceptedConnections(tenantId, linkedInAccountId);
      
      return res.json({
        success: true,
        message: 'Connection sync completed',
        data: result,
      });
    }

    // Otherwise, sync all active accounts for the tenant
    const { prisma } = await import('../../db/prisma/client.js');
    const linkedInAccounts = await prisma.linkedInAccount.findMany({
      where: {
        tenantId,
        isActive: true,
        status: 'OK',
      },
    });

    if (linkedInAccounts.length === 0) {
      return res.json({
        success: true,
        message: 'No active LinkedIn accounts found',
        data: {
          accountsProcessed: 0,
          totalUpdated: 0,
        },
      });
    }

    let totalUpdated = 0;
    let totalSkipped = 0;
    let totalNotFound = 0;
    const accountResults = [];

    for (const account of linkedInAccounts) {
      try {
        const result = await connectionService.syncAcceptedConnections(tenantId, account.id);
        totalUpdated += result.updatedProspects || 0;
        totalSkipped += result.skippedProspects || 0;
        totalNotFound += result.notFoundProspects || 0;
        
        accountResults.push({
          accountId: account.id,
          accountName: account.profileName,
          ...result,
        });
      } catch (error: any) {
        console.error(`[Step 5] ❌ Failed to sync account ${account.id}:`, error.message);
        accountResults.push({
          accountId: account.id,
          accountName: account.profileName,
          success: false,
          error: error.message,
        });
      }
    }

    res.json({
      success: true,
      message: `Connection sync completed for ${linkedInAccounts.length} account(s)`,
      data: {
        accountsProcessed: linkedInAccounts.length,
        totalUpdated,
        totalSkipped,
        totalNotFound,
        accounts: accountResults,
      },
    });
  } catch (error: any) {
    console.error('[Step 5] ❌ Sync connections error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to sync connections',
    });
  }
}
