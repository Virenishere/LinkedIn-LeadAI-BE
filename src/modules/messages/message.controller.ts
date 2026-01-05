import { Request, Response } from 'express';
import { messagesService } from './message.service.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../db/prisma/client.js';
/**
 * POST /api/v1/messages/send
 * Send a message to a LinkedIn conversation
 */
export async function sendMessage(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

if (!tenantId) {
  return res.status(401).json({
    success: false,
    error: 'Tenant not found in token',
  });
}
    const { chatId, message } = req.body;

    // Validation
    if (!chatId) {
      return res.status(400).json({
        success: false,
        error: 'chatId is required',
      });
    }

    if (!message || typeof message !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'message (string) is required',
      });
    }

    if (message.trim().length === 0) {
      return res.status(400).json({
        success: false,
        error: 'message cannot be empty',
      });
    }

    if (message.length > 8000) {
      return res.status(400).json({
        success: false,
        error: 'message is too long (max 8000 characters)',
      });
    }

    // Send message
    const result = await messagesService.sendMessage({
      chatId,
      message: message.trim(),
      tenantId,
    });

    res.json({
      success: true,
      data: result,
      message: 'Message sent successfully',
    });
  } catch (error: any) {
    console.error('❌ Send message error:', error);

    // Handle specific error cases
    if (error.message.includes('No active LinkedIn account')) {
      return res.status(404).json({
        success: false,
        error: error.message,
      });
    }

    if (error.message.includes('UNIPILE_API_KEY not configured')) {
      return res.status(500).json({
        success: false,
        error: 'Server configuration error',
      });
    }

    res.status(500).json({
      success: false,
      error: error.message || 'Failed to send message',
    });
  }
}


/**
 * GET /api/v1/messages/history/:chatId
 * Get message history for a conversation
 */
export async function getMessageHistory(req: Request, res: Response) {
  try {
    const { chatId } = req.params;
    const limit = parseInt(req.query.limit as string) || 50;

    if (!chatId) {
      return res.status(400).json({
        success: false,
        error: 'chatId is required',
      });
    }

    if (limit < 1 || limit > 200) {
      return res.status(400).json({
        success: false,
        error: 'limit must be between 1 and 200',
      });
    }

    const messages = await messagesService.getMessageHistory(chatId, limit);

    res.json({
      success: true,
      data: {
        chatId,
        count: messages.length,
        messages,
      },
    });
  } catch (error: any) {
    console.error('❌ Get message history error:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to fetch message history',
    });
  }
}

/**
 * GET /api/v1/messages/chats
 * Get all active chats for the tenant
 */
export async function getActiveChats(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

if (!tenantId) {
  return res.status(401).json({
    success: false,
    error: 'Tenant not found in token',
  });
}

    const chats = await messagesService.getActiveChats(tenantId);

    res.json({
      success: true,
      data: {
        count: chats.length,
        chats,
      },
    });
  } catch (error: any) {
    console.error('❌ Get active chats error:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to fetch active chats',
    });
  }
}
