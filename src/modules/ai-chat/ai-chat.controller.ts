import { Request, Response } from 'express';
import { aiChatService } from './ai-chat.service.js';
import { prisma } from '../../db/prisma/client.js';

export class AIChatController {
  /**
   * GET /api/v1/ai-chat
   * Get all AI chats for a tenant
   */
  async getChats(req: Request, res: Response) {
    try {
      const tenantId = (req as any).tenantId;
      const status = req.query.status as string | undefined;

      const chats = await aiChatService.getChats(tenantId, status);

      return res.json({
        success: true,
        data: chats,
      });
    } catch (error: any) {
      console.error('[AIChat] Error getting chats:', error);
      return res.status(500).json({
        success: false,
        message: 'Failed to get AI chats',
        error: error.message,
      });
    }
  }

  /**
   * POST /api/v1/ai-chat
   * Create a new AI chat
   */
  async createChat(req: Request, res: Response) {
    try {
      const tenantId = (req as any).tenantId;
      const { prospectId, linkedInAccountId, initialPrompt, followUpDays } = req.body;

      if (!prospectId || !linkedInAccountId) {
        return res.status(400).json({
          success: false,
          message: 'prospectId and linkedInAccountId are required',
        });
      }

      const chat = await aiChatService.createAIChat({
        prospectId,
        tenantId,
        linkedInAccountId,
        initialPrompt,
        followUpDays,
      });

      return res.json({
        success: true,
        data: chat,
      });
    } catch (error: any) {
      console.error('[AIChat] Error creating chat:', error);
      return res.status(500).json({
        success: false,
        message: 'Failed to create AI chat',
        error: error.message,
      });
    }
  }

  /**
   * PATCH /api/v1/ai-chat/:chatId
   * Update chat configuration
   */
  async updateChat(req: Request, res: Response) {
    try {
      const tenantId = (req as any).tenantId;
      const { chatId } = req.params;
      const { initialPrompt, followUpDays } = req.body;

      const chat = await aiChatService.updateChatConfig(chatId, tenantId, {
        initialPrompt,
        followUpDays,
      });

      return res.json({
        success: true,
        data: chat,
      });
    } catch (error: any) {
      console.error('[AIChat] Error updating chat:', error);
      return res.status(500).json({
        success: false,
        message: 'Failed to update AI chat',
        error: error.message,
      });
    }
  }

  /**
   * POST /api/v1/ai-chat/:chatId/send-meeting-link
   * Send meeting link and close chat
   */
  async sendMeetingLink(req: Request, res: Response) {
    try {
      const tenantId = (req as any).tenantId;
      const { chatId } = req.params;
      const { meetingLink } = req.body;

      if (!meetingLink) {
        return res.status(400).json({
          success: false,
          message: 'meetingLink is required',
        });
      }

      await aiChatService.sendMeetingLink({
        chatId,
        tenantId,
        meetingLink,
      });

      return res.json({
        success: true,
        message: 'Meeting link sent and chat closed',
      });
    } catch (error: any) {
      console.error('[AIChat] Error sending meeting link:', error);
      return res.status(500).json({
        success: false,
        message: 'Failed to send meeting link',
        error: error.message,
      });
    }
  }

  /**
   * POST /api/v1/ai-chat/:chatId/send-follow-up
   * Manually trigger a follow-up
   */
  async sendFollowUp(req: Request, res: Response) {
    try {
      const tenantId = (req as any).tenantId;
      const { chatId } = req.params;

      await aiChatService.sendFollowUp({
        chatId,
        tenantId,
      });

      return res.json({
        success: true,
        message: 'Follow-up sent',
      });
    } catch (error: any) {
      console.error('[AIChat] Error sending follow-up:', error);
      return res.status(500).json({
        success: false,
        message: 'Failed to send follow-up',
        error: error.message,
      });
    }
  }

  /**
   * POST /api/v1/ai-chat/create-missing
   * Create AI chats for all connected prospects that don't have one
   * Useful for fixing manually connected users or missed webhooks
   */
  async createMissingChats(req: Request, res: Response) {
    try {
      const tenantId = (req as any).tenantId;

      const result = await aiChatService.createMissingAIChats(tenantId);

      return res.json({
        success: true,
        message: `Created ${result.created} AI chats, ${result.errors} errors`,
        data: result,
      });
    } catch (error: any) {
      console.error('[AIChat] Error creating missing chats:', error);
      return res.status(500).json({
        success: false,
        message: 'Failed to create missing AI chats',
        error: error.message,
      });
    }
  }
}

export const aiChatController = new AIChatController();
