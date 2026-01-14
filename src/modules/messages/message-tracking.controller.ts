import { Request, Response } from 'express';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../db/prisma/client.js';

/**
 * Message Tracking Controller
 * 
 * Provides API endpoints for the message tracking panel in the frontend
 * Shows all message automation activity, status, and history
 */

/**
 * GET /api/v1/messages/tracking
 * Get message tracking data for all prospects
 * Query params: ?status=xxx&leadStatus=xxx&limit=50&offset=0
 */
export async function getMessageTracking(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    if (!user || !user.tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const { status, leadStatus, followUpStage, limit, offset, search } = req.query;

    const where: any = {
      tenantId: user.tenantId,
    };

    // Filter by status
    if (status) {
      where.status = status;
    }

    // Filter by lead status
    if (leadStatus) {
      where.leadStatus = leadStatus;
    }

    // Filter by follow-up stage
    if (followUpStage) {
      where.followUpStage = followUpStage;
    }

    // Search by name
    if (search) {
      where.OR = [
        { fullName: { contains: search as string, mode: 'insensitive' } },
        { firstName: { contains: search as string, mode: 'insensitive' } },
        { lastName: { contains: search as string, mode: 'insensitive' } },
        { company: { contains: search as string, mode: 'insensitive' } },
      ];
    }

    const [prospects, total] = await Promise.all([
      prisma.prospect.findMany({
        where,
        take: limit ? parseInt(limit as string) : 100,
        skip: offset ? parseInt(offset as string) : 0,
        orderBy: [
          { lastMessageSentAt: 'desc' },
          { connectionAcceptedAt: 'desc' },
        ],
        select: {
          id: true,
          fullName: true,
          firstName: true,
          lastName: true,
          company: true,
          position: true,
          headline: true,
          avatarUrl: true,
          linkedInUrl: true,
          status: true,
          leadStatus: true,
          followUpStage: true,
          messagesSentCount: true,
          messagesReceivedCount: true,
          hasReplied: true,
          lastMessageSentAt: true,
          lastMessageReceivedAt: true,
          nextFollowUpAt: true,
          connectionAcceptedAt: true,
          pausedAutomation: true,
          reviewRequired: true,
          aiGeneratedMessage: true,
          createdAt: true,
        },
      }),
      prisma.prospect.count({ where }),
    ]);

    // Get statistics
    const stats = await getMessageTrackingStats(user.tenantId);

    return res.json({
      success: true,
      total,
      stats,
      data: prospects.map((p) => ({
        ...p,
        messageStage: getMessageStage(p.followUpStage),
        automationStatus: getAutomationStatus(p),
        nextAction: getNextAction(p),
      })),
    });
  } catch (error: any) {
    console.error('[Message Tracking] Error:', error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

/**
 * GET /api/v1/messages/tracking/:prospectId
 * Get detailed message tracking for a specific prospect
 */
export async function getProspectMessageTracking(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    if (!user || !user.tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const { prospectId } = req.params;

    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId: user.tenantId,
      },
      include: {
        linkedInAccount: {
          select: {
            id: true,
            profileName: true,
            avatarUrl: true,
          },
        },
      },
    });

    if (!prospect) {
      return res.status(404).json({
        success: false,
        message: 'Prospect not found',
      });
    }

    // Get message history from webhooks
    const messageHistory = await prisma.webhookEvent.findMany({
      where: {
        source: 'UNIPILE',
        type: {
          in: ['MESSAGE_SENT', 'MESSAGE_RECEIVED', 'message.sent', 'message.received'],
        },
        payload: {
          path: ['object', 'attendees'],
          array_contains: [
            {
              attendee_provider_id: prospect.linkedInId,
            },
          ],
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    return res.json({
      success: true,
      data: {
        prospect: {
          ...prospect,
          messageStage: getMessageStage(prospect.followUpStage),
          automationStatus: getAutomationStatus(prospect),
          nextAction: getNextAction(prospect),
        },
        messageHistory: messageHistory.map((w) => ({
          id: w.id,
          type: w.type,
          timestamp: w.createdAt,
          payload: w.payload,
        })),
        timeline: buildMessageTimeline(prospect, messageHistory),
      },
    });
  } catch (error: any) {
    console.error('[Message Tracking] Error:', error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

/**
 * Get message tracking statistics
 */
async function getMessageTrackingStats(tenantId: string) {
  const [
    total,
    withMessages,
    replied,
    pendingFollowUp,
    inAutomation,
    paused,
    needsReview,
    byStage,
    byLeadStatus,
  ] = await Promise.all([
    prisma.prospect.count({ where: { tenantId } }),
    prisma.prospect.count({
      where: {
        tenantId,
        messagesSentCount: { gt: 0 },
      },
    }),
    prisma.prospect.count({
      where: {
        tenantId,
        hasReplied: true,
      },
    }),
    prisma.prospect.count({
      where: {
        tenantId,
        nextFollowUpAt: { lte: new Date() },
        hasReplied: false,
        pausedAutomation: false,
      },
    }),
    prisma.prospect.count({
      where: {
        tenantId,
        followUpStage: {
          in: ['MESSAGE_1_SENT', 'MESSAGE_2_SENT', 'MESSAGE_3_SENT', 'LTFU_ACTIVE'],
        },
        hasReplied: false,
        pausedAutomation: false,
      },
    }),
    prisma.prospect.count({
      where: {
        tenantId,
        pausedAutomation: true,
      },
    }),
    prisma.prospect.count({
      where: {
        tenantId,
        reviewRequired: true,
      },
    }),
    prisma.prospect.groupBy({
      by: ['followUpStage'],
      where: { tenantId },
      _count: true,
    }),
    prisma.prospect.groupBy({
      by: ['leadStatus'],
      where: { tenantId },
      _count: true,
    }),
  ]);

  return {
    total,
    withMessages,
    replied,
    pendingFollowUp,
    inAutomation,
    paused,
    needsReview,
    byStage: byStage.reduce((acc, item) => {
      acc[item.followUpStage || 'NONE'] = item._count;
      return acc;
    }, {} as Record<string, number>),
    byLeadStatus: byLeadStatus.reduce((acc, item) => {
      acc[item.leadStatus || 'UNQUALIFIED'] = item._count;
      return acc;
    }, {} as Record<string, number>),
  };
}

/**
 * Helper: Get message stage from follow-up stage
 */
function getMessageStage(followUpStage: string | null): number | 'LTFU' | 'NONE' {
  if (!followUpStage) return 'NONE';
  if (followUpStage === 'MESSAGE_1_SENT') return 1;
  if (followUpStage === 'MESSAGE_2_SENT') return 2;
  if (followUpStage === 'MESSAGE_3_SENT') return 3;
  if (followUpStage === 'LTFU_ACTIVE') return 'LTFU';
  if (followUpStage === 'REPLIED') return 'REPLIED';
  return 'NONE';
}

/**
 * Helper: Get automation status
 */
function getAutomationStatus(prospect: any): string {
  if (prospect.hasReplied) return 'REPLIED';
  if (prospect.pausedAutomation) return 'PAUSED';
  if (prospect.reviewRequired) return 'REVIEW_REQUIRED';
  if (prospect.followUpStage === 'LTFU_ACTIVE') return 'LTFU_ACTIVE';
  if (prospect.followUpStage && prospect.followUpStage !== 'NO_MESSAGE_SENT') return 'ACTIVE';
  return 'PENDING';
}

/**
 * Helper: Get next action
 */
function getNextAction(prospect: any): string {
  if (prospect.hasReplied) return 'Awaiting response';
  if (prospect.pausedAutomation) return 'Automation paused';
  if (prospect.reviewRequired) return 'Needs review';
  if (prospect.nextFollowUpAt) {
    const now = new Date();
    const next = new Date(prospect.nextFollowUpAt);
    if (next <= now) {
      return 'Follow-up due now';
    }
    const days = Math.ceil((next.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    return `Next follow-up in ${days} day${days !== 1 ? 's' : ''}`;
  }
  return 'No follow-up scheduled';
}

/**
 * Helper: Build message timeline
 */
function buildMessageTimeline(prospect: any, messageHistory: any[]): any[] {
  const timeline: any[] = [];

  // Add connection acceptance
  if (prospect.connectionAcceptedAt) {
    timeline.push({
      type: 'CONNECTION_ACCEPTED',
      timestamp: prospect.connectionAcceptedAt,
      message: 'Connection request accepted',
    });
  }

  // Add message sent events
  if (prospect.lastMessageSentAt) {
    timeline.push({
      type: 'MESSAGE_SENT',
      timestamp: prospect.lastMessageSentAt,
      message: `Message ${prospect.messagesSentCount} sent`,
      stage: getMessageStage(prospect.followUpStage),
    });
  }

  // Add message received events
  if (prospect.lastMessageReceivedAt) {
    timeline.push({
      type: 'MESSAGE_RECEIVED',
      timestamp: prospect.lastMessageReceivedAt,
      message: 'Response received',
    });
  }

  // Add webhook events
  messageHistory.forEach((w) => {
    timeline.push({
      type: w.type,
      timestamp: w.createdAt,
      payload: w.payload,
    });
  });

  // Sort by timestamp
  timeline.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  return timeline;
}
