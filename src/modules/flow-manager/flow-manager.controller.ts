import { Request, Response } from 'express';
import {
  triggerFlowAssignment,
  getTodayFlowStatus,
  getFlowAssignmentHistory,
} from '../../crons/process-daily-flow-assignment.js';

/**
 * Step 10: Flow Manager Controller
 * 
 * Handles API endpoints for daily flow assignment management
 */

/**
 * POST /api/v1/flow-manager/trigger
 * Manually trigger daily flow assignment
 */
export async function triggerDailyFlowAssignment(req: Request, res: Response) {
  try {
    const result = await triggerFlowAssignment();
    
    res.status(result.success ? 200 : 500).json({
      success: result.success,
      message: result.message,
      data: result.data,
    });
  } catch (error: any) {
    console.error('[Flow Manager] Error triggering flow assignment:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to trigger flow assignment',
      error: error.message,
    });
  }
}

/**
 * GET /api/v1/flow-manager/status
 * Get today's flow assignment status
 */
export async function getTodayStatus(req: Request, res: Response) {
  try {
    const tenantId = (req as any).user?.tenantId;
    const status = await getTodayFlowStatus(tenantId);
    
    res.json({
      success: true,
      data: status,
    });
  } catch (error: any) {
    console.error('[Flow Manager] Error getting today status:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to get today\'s flow status',
      error: error.message,
    });
  }
}

/**
 * GET /api/v1/flow-manager/history
 * Get flow assignment history
 */
export async function getHistory(req: Request, res: Response) {
  try {
    const tenantId = (req as any).user?.tenantId;
    const days = parseInt(req.query.days as string) || 7;
    
    const history = await getFlowAssignmentHistory(days, tenantId);
    
    res.json({
      success: true,
      data: {
        days,
        history,
      },
    });
  } catch (error: any) {
    console.error('[Flow Manager] Error getting history:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to get flow assignment history',
      error: error.message,
    });
  }
}

/**
 * GET /api/v1/flow-manager/queue-counts
 * Get counts of prospects in each queue
 */
export async function getQueueCounts(req: Request, res: Response) {
  try {
    const tenantId = (req as any).user?.tenantId;
    const { prisma } = await import('../../db/prisma/client.js');
    
    // Get counts for each status category
    // Note: Some InMail status types may need Prisma client regeneration
    const [
      inPipeline,
      requestInQueue,
      connectionPending,
      acceptedRequest,
      openProfile,
      inmailReadyToReview,
      readyToSendInmail,
      inmailSent,
      readyToSend,
      message1Sent,
      message2Sent,
      message3Sent,
      replied,
    ] = await Promise.all([
      prisma.prospect.count({ where: { tenantId, status: 'IN_PIPELINE' } }),
      prisma.prospect.count({ where: { tenantId, status: 'REQUEST_IN_QUEUE' } }),
      prisma.prospect.count({ where: { tenantId, status: 'CONNECTION_PENDING' } }),
      prisma.prospect.count({ where: { tenantId, status: 'ACCEPTED_REQUEST' } }),
      prisma.prospect.count({ where: { tenantId, status: 'OPEN_PROFILE' } }),
      prisma.prospect.count({ where: { tenantId, status: 'INMAIL_READY_TO_REVIEW' as any } }),
      prisma.prospect.count({ where: { tenantId, status: 'READY_TO_SEND_INMAIL' as any } }),
      prisma.prospect.count({ where: { tenantId, status: 'INMAIL_SENT' as any } }),
      prisma.prospect.count({ where: { tenantId, status: 'READY_TO_SEND' } }),
      prisma.prospect.count({ where: { tenantId, status: 'MESSAGE_1_SENT' } }),
      prisma.prospect.count({ where: { tenantId, status: 'MESSAGE_2_SENT' } }),
      prisma.prospect.count({ where: { tenantId, status: 'MESSAGE_3_SENT' } }),
      prisma.prospect.count({ where: { tenantId, status: 'REPLIED' } }),
    ]);
    
    res.json({
      success: true,
      data: {
        connectionFlow: {
          inPipeline,
          requestInQueue,
          connectionPending,
          acceptedRequest,
          readyToSend,
          message1Sent,
          message2Sent,
          message3Sent,
          replied,
        },
        inmailFlow: {
          openProfile,
          inmailReadyToReview,
          readyToSendInmail,
          inmailSent,
        },
        totals: {
          connectionPipeline: inPipeline + requestInQueue + connectionPending,
          connectionActive: acceptedRequest + readyToSend + message1Sent + message2Sent + message3Sent,
          inmailPipeline: openProfile + inmailReadyToReview + readyToSendInmail,
          inmailActive: inmailSent,
          replied,
        },
      },
    });
  } catch (error: any) {
    console.error('[Flow Manager] Error getting queue counts:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to get queue counts',
      error: error.message,
    });
  }
}

/**
 * POST /api/v1/flow-manager/move-to-queue
 * Manually move prospects to connection queue
 */
export async function moveToQueue(req: Request, res: Response) {
  try {
    const tenantId = (req as any).user?.tenantId;
    const { prospectIds, linkedInAccountId } = req.body;
    
    if (!prospectIds || !Array.isArray(prospectIds) || prospectIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'prospectIds array is required',
      });
    }
    
    const { prisma } = await import('../../db/prisma/client.js');
    
    // Move specified prospects to REQUEST_IN_QUEUE
    const result = await prisma.prospect.updateMany({
      where: {
        id: { in: prospectIds },
        tenantId,
        status: 'IN_PIPELINE',
        ...(linkedInAccountId ? { linkedInAccountId } : {}),
      },
      data: {
        status: 'REQUEST_IN_QUEUE',
      },
    });
    
    res.json({
      success: true,
      message: `Moved ${result.count} prospects to connection queue`,
      data: {
        movedCount: result.count,
        requestedCount: prospectIds.length,
      },
    });
  } catch (error: any) {
    console.error('[Flow Manager] Error moving to queue:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to move prospects to queue',
      error: error.message,
    });
  }
}

/**
 * GET /api/v1/flow-manager/daily-usage
 * Get today's daily usage for all accounts
 */
export async function getDailyUsage(req: Request, res: Response) {
  try {
    const tenantId = (req as any).user?.tenantId;
    const { prisma } = await import('../../db/prisma/client.js');
    
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    // Get LinkedIn accounts for the tenant
    const accounts = await prisma.linkedInAccount.findMany({
      where: { tenantId, isActive: true },
      select: {
        id: true,
        profileName: true,
        accountType: true,
      },
    });
    
    // Get usage for each account
    const usageData = await Promise.all(
      accounts.map(async (account) => {
        const usage = await prisma.dailyAccountUsage.findUnique({
          where: {
            linkedInAccountId_date: {
              linkedInAccountId: account.id,
              date: today,
            },
          },
        });
        
        return {
          accountId: account.id,
          profileName: account.profileName,
          accountType: account.accountType,
          usage: {
            connectionsSent: usage?.connectionsSent || 0,
            hourlyConnectionsSent: usage?.hourlyConnectionsSent || 0,
            messagesSent: usage?.messagesSent || 0,
            inmailsSent: usage?.inMailsSent || 0,
            postsLiked: usage?.postsLikedToday || 0,
          },
          limits: {
            dailyLimit: usage?.dailyLimit || 0,
            hourlyLimit: usage?.hourlyLimit || 0,
          },
        };
      })
    );
    
    res.json({
      success: true,
      data: {
        date: today.toISOString().split('T')[0],
        accounts: usageData,
      },
    });
  } catch (error: any) {
    console.error('[Flow Manager] Error getting daily usage:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to get daily usage',
      error: error.message,
    });
  }
}

