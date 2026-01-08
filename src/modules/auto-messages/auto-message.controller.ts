// auto-message.controller.ts
// This module is a placeholder for future auto-message functionality
// The 'connection' and 'welcomeMessage' models are not yet in the schema

import { Request, Response } from 'express';
import { autoMessageService } from './auto-message.service.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';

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
        message: result.message || 'Auto-message feature not yet implemented',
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

      console.log('[sendToFollowers] Starting for tenant:', user.tenantId);

      const result = await autoMessageService.sendMessageToAllFollowers(
        user.tenantId,
        message.trim(),
      );

      return res.status(200).json({
        success: true,
        data: result,
        message: result.message || 'Auto-message feature not yet implemented',
      });
    } catch (error: any) {
      console.error('[sendToFollowers] Error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to send messages',
      });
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

      return res.status(501).json({
        success: false,
        message: 'Auto-message feature not yet implemented - missing schema models',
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

      return res.status(200).json({
        success: true,
        data: {
          enabled: false,
          messagesSent: 0,
          lastRun: null,
          pendingConnections: 0,
          message: 'Auto-message feature not yet implemented - missing schema models',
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
