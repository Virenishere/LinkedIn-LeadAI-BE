import { Request, Response } from 'express';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { connectionMessageAutomationService } from '../../services/connection-message-automation.service.js';
import { triggerConnectionMessageAutomation } from '../../crons/process-connection-message-automation.js';
import { prisma } from '../../db/prisma/client.js';

/**
 * Message Automation Controller
 * Provides endpoints to manually trigger and manage message automation
 */

/**
 * POST /api/v1/automations/messages/trigger
 * Manually trigger message automation for all pending connections
 */
export async function triggerMessageAutomation(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    if (!user || !user.tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    console.log(`[Message Automation API] Manual trigger requested by user ${user.id}`);

    const result = await triggerConnectionMessageAutomation();

    return res.json({
      success: true,
      message: 'Message automation triggered successfully',
      result,
    });
  } catch (error: any) {
    console.error('[Message Automation API] Error:', error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

/**
 * POST /api/v1/automations/messages/trigger/:prospectId
 * Manually trigger message automation for a specific prospect
 */
export async function triggerProspectMessageAutomation(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    if (!user || !user.tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const { prospectId } = req.params;

    // Verify prospect belongs to tenant
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId: user.tenantId,
      },
      include: {
        linkedInAccount: true,
      },
    });

    if (!prospect) {
      return res.status(404).json({
        success: false,
        message: 'Prospect not found',
      });
    }

    console.log(`[Message Automation API] Manual trigger for prospect ${prospectId}`);

    // Check if Message 1 needs to be sent
    if (prospect.messagesSentCount === 0) {
      const result = await connectionMessageAutomationService.handleConnectionAccepted({
        prospectId: prospect.id,
        tenantId: prospect.tenantId,
        linkedInAccountId: prospect.linkedInAccountId,
      });

      return res.json({
        success: result.success,
        message: result.success 
          ? 'Message 1 sent successfully' 
          : `Failed: ${result.reason}`,
        result,
      });
    } else {
      // Process follow-up if due
      const currentStage = prospect.followUpStage as 'MESSAGE_1_SENT' | 'MESSAGE_2_SENT' | 'MESSAGE_3_SENT';
      if (currentStage && ['MESSAGE_1_SENT', 'MESSAGE_2_SENT', 'MESSAGE_3_SENT'].includes(currentStage)) {
        const result = await connectionMessageAutomationService.processFollowUp({
          prospectId: prospect.id,
          tenantId: prospect.tenantId,
          currentStage,
        });

        return res.json({
          success: result.success,
          message: result.success 
            ? 'Follow-up message sent successfully' 
            : `Failed: ${result.reason}`,
          result,
        });
      } else {
        return res.json({
          success: false,
          message: 'No follow-up needed at this stage',
          currentStage: prospect.followUpStage,
        });
      }
    }
  } catch (error: any) {
    console.error('[Message Automation API] Error:', error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

/**
 * GET /api/v1/automations/messages/pending
 * Get all prospects pending message automation
 */
export async function getPendingMessageAutomations(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    if (!user || !user.tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    // Get prospects that need Message 1
    const pendingMessage1 = await prisma.prospect.findMany({
      where: {
        tenantId: user.tenantId,
        status: 'ACCEPTED_REQUEST',
        messagesSentCount: 0,
        hasReplied: false,
        pausedAutomation: false,
        connectionAcceptedAt: { not: null },
      },
      select: {
        id: true,
        fullName: true,
        company: true,
        linkedInUrl: true,
        connectionAcceptedAt: true,
      },
      orderBy: { connectionAcceptedAt: 'asc' },
      take: 100,
    });

    // Get prospects with due follow-ups
    const now = new Date();
    const pendingFollowUps = await prisma.prospect.findMany({
      where: {
        tenantId: user.tenantId,
        nextFollowUpAt: { lte: now },
        hasReplied: false,
        pausedAutomation: false,
        followUpStage: {
          in: ['MESSAGE_1_SENT', 'MESSAGE_2_SENT', 'MESSAGE_3_SENT', 'LTFU_ACTIVE'],
        },
      },
      select: {
        id: true,
        fullName: true,
        company: true,
        followUpStage: true,
        nextFollowUpAt: true,
        messagesSentCount: true,
      },
      orderBy: { nextFollowUpAt: 'asc' },
      take: 100,
    });

    return res.json({
      success: true,
      data: {
        pendingMessage1: {
          count: pendingMessage1.length,
          prospects: pendingMessage1,
        },
        pendingFollowUps: {
          count: pendingFollowUps.length,
          prospects: pendingFollowUps,
        },
      },
    });
  } catch (error: any) {
    console.error('[Message Automation API] Error:', error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}
