// auto-message.controller.ts
import { Request, Response } from 'express';
import { autoMessageService } from './auto-message.service.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../db/prisma/client.js';

class AutoMessageController {
  /**
   * POST /api/v1/auto-messages/process
   * Manually trigger auto-message processing for new followers
   */
  async processNewFollowers(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized - Missing tenant',
        });
      }

      console.log('[processNewFollowers] Processing for tenant:', user.tenantId);

      const result = await autoMessageService.processNewFollowers(user.tenantId);

      return res.status(200).json({
        success: true,
        data: result,
        message: `Processed ${result.processed} connections. Sent: ${result.successCount}, Failed: ${result.errorCount}`,
      });
    } catch (error: any) {
      console.error('[processNewFollowers] Error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to process new followers',
      });
    }
  }

  /**
   * POST /api/v1/auto-messages/send-to-followers
   * Send a specific message to all followers who haven't received a welcome message
   * Body: { message: string }
   */
  async sendToFollowers(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized - Missing tenant',
        });
      }

      const { message } = req.body;

      if (!message || typeof message !== 'string' || message.trim().length === 0) {
        return res.status(400).json({
          success: false,
          message: 'Message text is required',
        });
      }

      if (message.length > 8000) {
        return res.status(400).json({
          success: false,
          message: 'Message is too long (max 8000 characters)',
        });
      }

      console.log('[sendToFollowers] Starting for tenant:', user.tenantId);

      // Set a response timeout (25 seconds)
      let timeoutOccurred = false;
      const timeoutId = setTimeout(() => {
        if (!res.headersSent) {
          timeoutOccurred = true;
          res.status(202).json({
            success: true,
            data: {
              processed: 0,
              successCount: 0,
              errorCount: 0,
              message: 'Request is processing in background. Check status for updates.',
              timeout: true,
            },
          });
        }
      }, 25000);

      try {
        const result = await autoMessageService.sendMessageToAllFollowers(
          user.tenantId,
          message.trim(),
        );

        clearTimeout(timeoutId);

        if (!res.headersSent && !timeoutOccurred) {
          return res.status(200).json({
            success: true,
            data: result,
            message:
              result.message ||
              `Processed ${result.processed} followers. Sent: ${result.successCount}, Failed: ${result.errorCount}`,
          });
        }
      } catch (serviceError: any) {
        clearTimeout(timeoutId);

        if (!res.headersSent && !timeoutOccurred) {
          console.error('[sendToFollowers] Service error:', serviceError);

          return res.status(500).json({
            success: false,
            message: serviceError.message || 'Failed to send messages',
            details: process.env.NODE_ENV === 'development' ? serviceError.stack : undefined,
          });
        }
      }
    } catch (error: any) {
      console.error('[sendToFollowers] Controller error:', error);

      if (!res.headersSent) {
        return res.status(500).json({
          success: false,
          message: error.message || 'Failed to send messages',
        });
      }
    }
  }

  /**
   * POST /api/v1/auto-messages/send-individual
   * Send a message to a specific LinkedIn contact
   * Body: { linkedInId: string, conversationId: string, message: string }
   */
  async sendIndividualMessage(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized - Missing tenant',
        });
      }

      const { linkedInId, conversationId, message } = req.body;

      if (!conversationId || !message) {
        return res.status(400).json({
          success: false,
          message: 'conversationId and message are required',
        });
      }

      if (typeof message !== 'string' || message.trim().length === 0) {
        return res.status(400).json({
          success: false,
          message: 'Message must be a non-empty string',
        });
      }

      if (message.length > 8000) {
        return res.status(400).json({
          success: false,
          message: 'Message is too long (max 8000 characters)',
        });
      }

      console.log('[sendIndividualMessage] Sending message:', {
        tenantId: user.tenantId,
        linkedInId,
        conversationId,
        messageLength: message.length,
      });

      const result = await autoMessageService.sendIndividualMessage({
        tenantId: user.tenantId,
        linkedInId: linkedInId || conversationId,
        conversationId,
        message: message.trim(),
      });

      return res.status(200).json({
        success: true,
        data: result,
        message: 'Message sent successfully',
      });
    } catch (error: any) {
      console.error('[sendIndividualMessage] Error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to send message',
      });
    }
  }

  /**
   * GET /api/v1/auto-messages/status
   * Get auto-message status for the tenant
   */
  async getStatus(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized - Missing tenant',
        });
      }

      // Get LinkedIn account
      const linkedInAccount = await prisma.linkedInAccount.findFirst({
        where: { tenantId: user.tenantId, isActive: true },
      });

      if (!linkedInAccount) {
        return res.status(200).json({
          success: true,
          data: {
            enabled: false,
            messagesSent: 0,
            lastRun: null,
            pendingConnections: 0,
          },
        });
      }

      // Get pending connections (haven't received welcome message)
      const pendingCount = await prisma.connection.count({
        where: {
          linkedInAccountId: linkedInAccount.id,
          welcomeMessageSent: false,
        },
      });

      // Get total messages sent
      const totalMessagesSent = await prisma.connection.count({
        where: {
          linkedInAccountId: linkedInAccount.id,
          welcomeMessageSent: true,
        },
      });

      // Get last sent message
      const lastConnection = await prisma.connection.findFirst({
        where: {
          linkedInAccountId: linkedInAccount.id,
          welcomeMessageSent: true,
        },
        orderBy: { welcomeMessageSentAt: 'desc' },
      });

      return res.status(200).json({
        success: true,
        data: {
          enabled: true,
          messagesSent: totalMessagesSent,
          lastRun: lastConnection?.welcomeMessageSentAt || null,
          pendingConnections: pendingCount,
        },
      });
    } catch (error: any) {
      console.error('[getStatus] Error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to get status',
      });
    }
  }
}

export const autoMessageController = new AutoMessageController();
