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
 * GET /api/v1/messages/chat/:chatId/info
 * Get conversation info for a chatId (helps debug conversation_id issues)
 */
export async function getChatInfo(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    if (!user?.tenantId) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    const { chatId } = req.params;

    // Find webhook events matching this chatId
    const webhooks = await prisma.webhookEvent.findMany({
      where: {
        source: 'UNIPILE',
        type: {
          in: [
            'message.received',
            'MESSAGE_RECEIVED',
            'message.sent',
            'MESSAGE_SENT',
            'conversation.created',
            'CONVERSATION_CREATED',
          ],
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    const matchingWebhooks = webhooks
      .map((w: any) => {
        const payload = w.payload as any;
        const object = payload?.object || payload;
        
        const chat_id = object?.chat_id || payload?.chat_id;
        const conversation_id = object?.conversation_id || payload?.conversation_id;
        const thread_id = object?.thread_id || payload?.thread_id;
        
        if (
          chat_id === chatId ||
          conversation_id === chatId ||
          thread_id === chatId ||
          object?.id === chatId
        ) {
          return {
            webhookId: w.id,
            type: w.type,
            createdAt: w.createdAt,
            chat_id,
            conversation_id,
            thread_id,
            object_id: object?.id,
          };
        }
        return null;
      })
      .filter(Boolean);

    if (matchingWebhooks.length === 0) {
      return res.json({
        success: false,
        message: `No webhook events found matching chatId: ${chatId}`,
        chatId,
        suggestion: 'Check if this chatId exists in your webhook events',
        recentWebhooks: webhooks.slice(0, 5).map((w: any) => {
          const payload = w.payload as any;
          const object = payload?.object || payload;
          return {
            type: w.type,
            chat_id: object?.chat_id || payload?.chat_id,
            conversation_id: object?.conversation_id || payload?.conversation_id,
            thread_id: object?.thread_id || payload?.thread_id,
          };
        }),
      });
    }

    return res.json({
      success: true,
      chatId,
      matches: matchingWebhooks,
      recommendedConversationId:
        matchingWebhooks[0]?.conversation_id ||
        matchingWebhooks[0]?.thread_id ||
        matchingWebhooks[0]?.chat_id,
      message: 'Use the recommendedConversationId when sending messages',
    });
  } catch (error: any) {
    console.error('❌ Error getting chat info:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to get chat info',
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
