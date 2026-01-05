import { Request, Response } from 'express';
import { aiMessagingService } from './ai-messaging.service.js';

export class AIMessagingController {
  /**
   * POST /api/v1/ai-chat/sync-connections
   * Sync all followers/connections from LinkedIn
   */
  async syncConnections(req: Request, res: Response) {
    try {
      const tenantId = (req as any).tenantId;

      const result = await aiMessagingService.syncConnections(tenantId);

      return res.json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error('[AIMessaging] Error syncing connections:', error);
      return res.status(500).json({
        success: false,
        message: 'Failed to sync connections',
        error: error.message,
      });
    }
  }

  /**
   * POST /api/v1/ai-chat/send-to-all
   * Send AI messages to all connected prospects
   */
  async sendToAll(req: Request, res: Response) {
    try {
      const tenantId = (req as any).tenantId;
      const { customPrompt, useOpenAI } = req.body;

      const result = await aiMessagingService.sendAIMessagesToAll({
        tenantId,
        customPrompt,
        useOpenAI: useOpenAI !== false, // Default to true
      });

      return res.json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error('[AIMessaging] Error sending messages:', error);
      return res.status(500).json({
        success: false,
        message: 'Failed to send messages',
        error: error.message,
      });
    }
  }

  /**
   * GET /api/v1/ai-chat/dashboard
   * Get all AI messages for dashboard
   */
  async getDashboard(req: Request, res: Response) {
    try {
      const tenantId = (req as any).tenantId;

      const dashboard = await aiMessagingService.getAIMessagesDashboard(tenantId);

      return res.json({
        success: true,
        data: dashboard,
      });
    } catch (error: any) {
      console.error('[AIMessaging] Error getting dashboard:', error);
      return res.status(500).json({
        success: false,
        message: 'Failed to get dashboard',
        error: error.message,
      });
    }
  }
}

export const aiMessagingController = new AIMessagingController();
