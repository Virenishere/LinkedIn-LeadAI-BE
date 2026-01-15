import { Router } from 'express';
import { authMiddleware } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../db/prisma/client.js';
import { linkedinService } from '../linkedin/linkedin.service.js';
import { updateDailyStats } from '../linkedin/linkedin-scraping.controller.js';
import type { ProspectStatus } from '../../types/prisma.js';

const router = Router();

// All routes require authentication
router.use(authMiddleware());

/**
 * GET /api/v1/soul-scan/pending
 * Get list of prospects with pending soul scan messages awaiting review
 * 
 * Query params:
 *   limit?: number (default: 50)
 *   offset?: number (default: 0)
 * 
 * Returns: Array of prospects with generated messages pending review
 */
router.get('/pending', async (req, res) => {
  try {
    const tenantId = (req as any).user?.tenantId;
    
    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Tenant ID not found',
      });
    }

    const limit = parseInt(req.query.limit as string) || 50;
    const offset = parseInt(req.query.offset as string) || 0;

    // Find prospects with generated messages pending review
    const [prospects, total] = await Promise.all([
      prisma.prospect.findMany({
        where: {
          tenantId,
          status: 'ACCEPTED_REQUEST',
          reviewRequired: true,
          adjustedMessage1: { not: null },
          sentFirstMessage: false,
          firstMessageSentAt: null,
          hasReplied: false,
        },
        select: {
          id: true,
          fullName: true,
          headline: true,
          company: true,
          position: true,
          location: true,
          avatarUrl: true,
          adjustedMessage1: true,
          profileSummary: true,
          connectionAcceptedAt: true,
          messagesGeneratedAt: true,
          linkedInUrl: true,
        },
        orderBy: {
          messagesGeneratedAt: 'asc', // Oldest first
        },
        take: limit,
        skip: offset,
      }),
      prisma.prospect.count({
        where: {
          tenantId,
          status: 'ACCEPTED_REQUEST',
          reviewRequired: true,
          adjustedMessage1: { not: null },
          sentFirstMessage: false,
          firstMessageSentAt: null,
          hasReplied: false,
        },
      }),
    ]);

    return res.json({
      success: true,
      data: {
        prospects,
        total,
        limit,
        offset,
      },
    });
  } catch (error: any) {
    console.error('[Soul Scan Review] Error getting pending messages:', error.message);
    return res.status(500).json({
      success: false,
      message: `Failed to get pending messages: ${error.message}`,
    });
  }
});

/**
 * POST /api/v1/soul-scan/approve/:prospectId
 * Approve and send a pending soul scan message
 * 
 * Params: prospectId
 * 
 * Returns: Success confirmation with sent message details
 */
router.post('/approve/:prospectId', async (req, res) => {
  try {
    const tenantId = (req as any).user?.tenantId;
    const { prospectId } = req.params;
    
    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Tenant ID not found',
      });
    }

    // Get prospect with all necessary data
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId, // Ensure tenant ownership
        reviewRequired: true,
        adjustedMessage1: { not: null },
        sentFirstMessage: false,
        firstMessageSentAt: null,
      },
      include: {
        linkedInAccount: true,
        connectionAutomation: {
          select: {
            id: true,
            tenantId: true,
          },
        },
      },
    });

    if (!prospect) {
      return res.status(404).json({
        success: false,
        message: 'Prospect not found or message already sent',
      });
    }

    if (!prospect.adjustedMessage1) {
      return res.status(400).json({
        success: false,
        message: 'No message generated for this prospect',
      });
    }

    const attendeeId = prospect.attendeeId || prospect.attendeeProviderId || prospect.linkedInId;
    if (!attendeeId) {
      return res.status(400).json({
        success: false,
        message: 'No attendee ID found - cannot send message',
      });
    }

    if (!prospect.linkedInAccount?.unipileId) {
      return res.status(400).json({
        success: false,
        message: 'No active LinkedIn account',
      });
    }

    // Send the message via LinkedIn API
    console.log(`[Soul Scan Review] 📤 Sending approved message to ${prospect.fullName}...`);
    
    try {
      await linkedinService.sendMessageToConnectedUser({
        tenantId: prospect.tenantId,
        linkedinProfileId: attendeeId,
        message: prospect.adjustedMessage1,
      });

      // Update prospect status - use updateMany to prevent race conditions
      const updateResult = await prisma.prospect.updateMany({
        where: { 
          id: prospect.id,
          sentFirstMessage: false, // Only update if not already sent
          firstMessageSentAt: null,
        },
        data: {
          status: 'MESSAGE_1_SENT' as ProspectStatus,
          sentFirstMessage: true,
          firstMessageSentAt: new Date(),
          lastMessageAt: new Date(),
          reviewRequired: false, // Clear review flag
          messagesSentCount: { increment: 1 },
          totalMessageCount: { increment: 1 },
        },
      });
      
      if (updateResult.count === 0) {
        return res.status(409).json({
          success: false,
          message: 'Message was already sent (race condition prevented)',
        });
      }

      // Update automation stats
      if (prospect.connectionAutomationId) {
        await prisma.connectionAutomation.update({
          where: { id: prospect.connectionAutomationId },
          data: {
            welcomeMessagesSent: { increment: 1 },
          },
        });
      }

      // Track daily stats
      if (prospect.searchAutomationId) {
        await updateDailyStats(prospect.searchAutomationId, {
          firstMessagesSent: 1,
        });
      }

      console.log(`[Soul Scan Review] ✅ Message sent to ${prospect.fullName} 💫`);

      return res.json({
        success: true,
        message: 'Message sent successfully',
        data: {
          prospect: {
            id: prospect.id,
            fullName: prospect.fullName,
            headline: prospect.headline,
          },
          message: {
            content: prospect.adjustedMessage1,
            sentAt: new Date().toISOString(),
          },
        },
      });
    } catch (sendError: any) {
      // Check if this is a "not connected" error
      const errorMessage = sendError.message || '';
      const isNotConnected = errorMessage.includes('not to be first degree') || 
                             errorMessage.includes('no_connection_with_recipient') ||
                             errorMessage.includes('422');
      
      if (isNotConnected) {
        // Mark as not connected so we don't retry
        await prisma.prospect.update({
          where: { id: prospect.id },
          data: {
            status: 'CONNECTION_PENDING' as ProspectStatus,
            getRequest: 'Not actually connected - sync false positive',
            reviewRequired: false, // Clear review flag
          },
        });
      }

      throw sendError;
    }
  } catch (error: any) {
    console.error('[Soul Scan Review] Error approving message:', error.message);
    return res.status(500).json({
      success: false,
      message: `Failed to send message: ${error.message}`,
    });
  }
});

/**
 * POST /api/v1/soul-scan/reject/:prospectId
 * Reject/skip a pending soul scan message
 * 
 * Params: prospectId
 * Body (optional): { reason?: string }
 * 
 * Returns: Success confirmation
 */
router.post('/reject/:prospectId', async (req, res) => {
  try {
    const tenantId = (req as any).user?.tenantId;
    const { prospectId } = req.params;
    const { reason } = req.body;
    
    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Tenant ID not found',
      });
    }

    // Get prospect
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId, // Ensure tenant ownership
        reviewRequired: true,
        sentFirstMessage: false,
      },
    });

    if (!prospect) {
      return res.status(404).json({
        success: false,
        message: 'Prospect not found or already processed',
      });
    }

    // Clear the review flag and optionally clear the generated message
    // This allows the cron to regenerate if needed, or user can manually send later
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        reviewRequired: false,
        // Optionally clear the message to allow regeneration
        // adjustedMessage1: null,
        // Or keep it for reference but mark as rejected
        notes: reason 
          ? `${prospect.notes || ''}\n[Soul Scan Rejected] ${reason}`.trim()
          : prospect.notes,
      },
    });

    console.log(`[Soul Scan Review] ❌ Message rejected for ${prospect.fullName}`);

    return res.json({
      success: true,
      message: 'Message rejected successfully',
      data: {
        prospect: {
          id: prospect.id,
          fullName: prospect.fullName,
        },
      },
    });
  } catch (error: any) {
    console.error('[Soul Scan Review] Error rejecting message:', error.message);
    return res.status(500).json({
      success: false,
      message: `Failed to reject message: ${error.message}`,
    });
  }
});

/**
 * GET /api/v1/soul-scan/stats
 * Get statistics about pending soul scan messages
 * 
 * Returns: Statistics about pending, sent, and rejected messages
 */
router.get('/stats', async (req, res) => {
  try {
    const tenantId = (req as any).user?.tenantId;
    
    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Tenant ID not found',
      });
    }

    const [pending, sent, totalAccepted] = await Promise.all([
      // Pending review
      prisma.prospect.count({
        where: {
          tenantId,
          status: 'ACCEPTED_REQUEST',
          reviewRequired: true,
          adjustedMessage1: { not: null },
          sentFirstMessage: false,
          firstMessageSentAt: null,
        },
      }),
      // Already sent
      prisma.prospect.count({
        where: {
          tenantId,
          sentFirstMessage: true,
          firstMessageSentAt: { not: null },
        },
      }),
      // Total accepted connections
      prisma.prospect.count({
        where: {
          tenantId,
          status: 'ACCEPTED_REQUEST',
        },
      }),
    ]);

    return res.json({
      success: true,
      data: {
        pendingReview: pending,
        sent: sent,
        totalAccepted: totalAccepted,
      },
    });
  } catch (error: any) {
    console.error('[Soul Scan Review] Error getting stats:', error.message);
    return res.status(500).json({
      success: false,
      message: `Failed to get stats: ${error.message}`,
    });
  }
});

export default router;

