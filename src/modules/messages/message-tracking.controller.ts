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
          nextFollowUpAt: true,
          connectionAcceptedAt: true,
          pausedAutomation: true,
          reviewRequired: true,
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
    // The Prisma array_contains query might not work, so we fetch all and filter
    let messageHistory: any[] = [];
    
    try {
      // Try the Prisma query first (might work in some cases)
      messageHistory = await prisma.webhookEvent.findMany({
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
    } catch (queryError) {
      console.warn('[Message Tracking] Prisma query failed, using fallback method:', queryError);
    }
    
    // If query returned no results or failed, use fallback method
    if (!messageHistory || messageHistory.length === 0) {
      console.log('[Message Tracking] Using fallback method to find webhooks for LinkedIn ID:', prospect.linkedInId);
      console.log('[Message Tracking] Prospect tenantId:', user.tenantId);
      
      // Get LinkedIn accounts for this tenant to filter webhooks by account_id
      const linkedInAccounts = await prisma.linkedInAccount.findMany({
        where: { tenantId: user.tenantId },
        select: { unipileId: true },
      });
      
      const accountIds = linkedInAccounts
        .map((acc) => acc.unipileId)
        .filter((id): id is string => Boolean(id));
      
      console.log('[Message Tracking] Found', accountIds.length, 'LinkedIn accounts for tenant');
      
      if (accountIds.length === 0) {
        console.warn('[Message Tracking] No LinkedIn accounts found for tenant, cannot filter webhooks');
      } else {
        // Fetch all recent webhooks for this tenant and filter in JavaScript
        // We'll search through webhooks that match the tenant's account IDs
        const allWebhooks = await prisma.webhookEvent.findMany({
          where: {
            source: 'UNIPILE',
            type: {
              in: ['MESSAGE_SENT', 'MESSAGE_RECEIVED', 'message.sent', 'message.received'],
            },
            OR: accountIds.map((accountId) => ({
              payload: {
                path: ['account_id'],
                equals: accountId,
              },
            })),
          },
          orderBy: { createdAt: 'desc' },
          take: 2000, // Increase limit to search more webhooks
        });
        
        console.log('[Message Tracking] Fetched', allWebhooks.length, 'webhooks from tenant accounts');
        
        // Filter webhooks that match the prospect's LinkedIn ID
        messageHistory = allWebhooks.filter((w: any) => {
          if (!prospect.linkedInId) return false;
          
          const payload = w.payload as any;
          const object = payload?.object || payload?.data || payload;
          
          // Check attendees array (most common location)
          const attendees = object?.attendees || payload?.attendees || [];
          const attendeeMatch = attendees.some((a: any) => 
            a?.attendee_provider_id === prospect.linkedInId ||
            a?.attendee_id === prospect.linkedInId ||
            a?.id === prospect.linkedInId ||
            a?.provider_id === prospect.linkedInId ||
            a?.linkedin_id === prospect.linkedInId
          );
          
          // Check sender/receiver fields
          const senderMatch = 
            object?.sender?.id === prospect.linkedInId ||
            object?.sender?.provider_id === prospect.linkedInId ||
            object?.sender?.attendee_provider_id === prospect.linkedInId ||
            object?.sender?.linkedin_id === prospect.linkedInId ||
            payload?.sender?.id === prospect.linkedInId ||
            payload?.sender?.provider_id === prospect.linkedInId ||
            payload?.sender?.linkedin_id === prospect.linkedInId;
          
          const receiverMatch = 
            object?.receiver?.id === prospect.linkedInId ||
            object?.receiver?.provider_id === prospect.linkedInId ||
            object?.receiver?.linkedin_id === prospect.linkedInId ||
            payload?.receiver?.id === prospect.linkedInId ||
            payload?.receiver?.provider_id === prospect.linkedInId;
          
          // Check message sender/receiver (nested)
          const messageSenderMatch = 
            object?.message?.sender?.id === prospect.linkedInId ||
            object?.message?.sender?.provider_id === prospect.linkedInId ||
            object?.message?.sender?.linkedin_id === prospect.linkedInId ||
            payload?.message?.sender?.id === prospect.linkedInId;
          
          const messageReceiverMatch = 
            object?.message?.receiver?.id === prospect.linkedInId ||
            object?.message?.receiver?.provider_id === prospect.linkedInId ||
            payload?.message?.receiver?.id === prospect.linkedInId;
          
          const matches = attendeeMatch || senderMatch || receiverMatch || messageSenderMatch || messageReceiverMatch;
          
          if (matches) {
            console.log('[Message Tracking] Found matching webhook:', {
              id: w.id,
              type: w.type,
              createdAt: w.createdAt,
              hasAttendees: !!attendees.length,
              hasSender: !!(object?.sender || payload?.sender),
            });
          }
          
          return matches;
        }).slice(0, 50); // Limit to 50 most recent
        
        console.log(`[Message Tracking] Found ${messageHistory.length} matching webhooks using fallback method for LinkedIn ID: ${prospect.linkedInId}`);
        
        if (messageHistory.length === 0) {
          console.warn('[Message Tracking] No webhooks found matching LinkedIn ID:', prospect.linkedInId);
          console.warn('[Message Tracking] Prospect status:', prospect.status);
          console.warn('[Message Tracking] Prospect chatId:', prospect.chatId);
          console.warn('[Message Tracking] Searched', allWebhooks.length, 'webhooks total');
          
          // If prospect has a chatId, try to find webhooks by chatId instead
          if (prospect.chatId && prospect.chatId !== 'MISSING') {
            console.log('[Message Tracking] Trying to find webhooks by chatId:', prospect.chatId);
            const chatIdWebhooks = allWebhooks.filter((w: any) => {
              const payload = w.payload as any;
              const object = payload?.object || payload?.data || payload;
              const chatId = object?.chat_id || object?.conversation_id || object?.thread_id ||
                           payload?.chat_id || payload?.conversation_id || payload?.thread_id;
              return chatId === prospect.chatId;
            });
            
            if (chatIdWebhooks.length > 0) {
              console.log(`[Message Tracking] Found ${chatIdWebhooks.length} webhooks by chatId`);
              messageHistory = chatIdWebhooks.slice(0, 50);
            }
          }
          
          if (messageHistory.length === 0) {
            console.warn('[Message Tracking] This might indicate that no messages have been sent/received yet for this prospect, or webhooks are not being stored correctly');
          }
        }
      }
    }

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
  // REPLIED is not a valid return type, return 'NONE' instead
  if (followUpStage === 'REPLIED') return 'NONE';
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
  if (prospect.lastContactedByProspectAt) {
    timeline.push({
      type: 'MESSAGE_RECEIVED',
      timestamp: prospect.lastContactedByProspectAt,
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
