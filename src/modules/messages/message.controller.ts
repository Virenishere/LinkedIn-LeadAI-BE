import { Request, Response } from 'express';
import { messagesService } from './message.service.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../db/prisma/client.js';
/**
 * POST /api/v1/messages/send
 * Send a message to a LinkedIn conversation
 * 
 * Requires messageId parameter
 * The messageId will be resolved to conversation_id automatically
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

    // Log incoming request for debugging
    console.log('📨 Message send request received:', {
      hasMessageId: !!req.body.messageId,
      hasChatId: !!req.body.chatId,
      hasMessage: !!req.body.message,
      bodyKeys: Object.keys(req.body),
    });

    // Accept messageId (primary) or chatId (backward compatibility for frontend)
    const { messageId, chatId, message } = req.body;

    // Convert chatId to messageId for backward compatibility
    const finalMessageId = messageId || chatId;

    // Validation
    if (!finalMessageId) {
      console.error('❌ Missing messageId/chatId in request body:', { 
        body: req.body, 
        hasMessageId: !!messageId, 
        hasChatId: !!chatId 
      });
      return res.status(400).json({
        success: false,
        error: 'messageId is required (chatId is also accepted for backward compatibility)',
      });
    }

    // Check if this looks like a LinkedIn profile ID (starts with ACo/ACw)
    // If so, try to find the conversation_id first before attempting to send
    const isLinkedInProfileId = /^AC[ow][A-Z0-9_-]+$/i.test(finalMessageId);
    if (isLinkedInProfileId) {
      console.log('🔍 Detected LinkedIn profile ID in request, checking for existing conversation...');
      
      // Try to find conversation_id for this profile
      try {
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
          take: 500,
        });

        const matchingWebhook = webhooks.find((w: any) => {
          const payload = w.payload as any;
          const object = payload?.object || payload?.data || payload;
          return (
            payload?.attendees?.some((a: any) => 
              a?.attendee_provider_id === finalMessageId || 
              a?.attendee_id === finalMessageId
            ) ||
            object?.attendees?.some((a: any) => 
              a?.attendee_provider_id === finalMessageId || 
              a?.attendee_id === finalMessageId
            ) ||
            object?.sender?.id === finalMessageId ||
            payload?.sender?.id === finalMessageId ||
            object?.receiver?.id === finalMessageId ||
            payload?.receiver?.id === finalMessageId
          );
        });

        if (matchingWebhook) {
          const payload = matchingWebhook.payload as any;
          const object = payload?.object || payload?.data || payload;
          const foundConversationId = 
            object?.conversation_id || 
            payload?.conversation_id ||
            object?.chat_id ||
            payload?.chat_id ||
            object?.thread_id ||
            payload?.thread_id;
          
          if (foundConversationId && foundConversationId !== finalMessageId) {
            console.log('✅ Found conversation_id for profile ID, using it:', {
              profileId: finalMessageId,
              conversationId: foundConversationId,
            });
            // Use the found conversation_id instead
            const result = await messagesService.sendMessage({
              messageId: foundConversationId,
              message: message.trim(),
              tenantId,
            });
            return res.json({
              success: true,
              data: result,
              message: 'Message sent successfully',
            });
          }
        }
      } catch (lookupError) {
        console.warn('⚠️ Error during profile ID lookup:', lookupError);
        // Continue with normal flow - let service handle it
      }
      
      // If no conversation found, return helpful error immediately
      // Include the helper endpoint in the message so frontend can easily access it
      return res.status(404).json({
        success: false,
        error: 'No conversation found for this LinkedIn profile',
        message: `No conversation found for LinkedIn profile ID "${finalMessageId}". You need an existing conversation_id to send a message. Use GET /api/v1/messages/profile/${finalMessageId}/conversation to check if a conversation exists.`,
        profileId: finalMessageId,
        conversationLookupEndpoint: `/api/v1/messages/profile/${finalMessageId}/conversation`,
        details: {
          issue: 'The provided ID is a LinkedIn profile ID, not a conversation ID',
          solution: 'You need to use the conversation_id from an existing conversation, or start a conversation first',
        },
        help: {
          message: 'To send a message, you need an existing conversation. Options:',
          options: [
            `1. Check for existing conversation: GET /api/v1/messages/profile/${finalMessageId}/conversation`,
            '2. Use the conversation_id from webhook events (not the profile ID)',
            '3. Start a conversation first through LinkedIn or send a connection request with a message',
          ],
        },
      });
    }

    // Log if chatId is being used (for migration tracking)
    if (chatId && !messageId) {
      console.warn('⚠️ DEPRECATED: Frontend is using chatId. Please update to use messageId:', { chatId });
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

    // Send message using messageId (service will resolve it to conversation_id)
    const result = await messagesService.sendMessage({
      messageId: finalMessageId,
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
    console.error('❌ Error stack:', error?.stack);
    console.error('❌ Error details:', {
      message: error?.message,
      name: error?.name,
      response: error?.response?.data,
      status: error?.response?.status,
    });

    // Extract error message safely
    let errorMessage = error?.message || error?.toString() || 'Failed to send message';
    const errorString = String(errorMessage).toLowerCase();
    
    // Check if this is a LinkedIn profile ID error and provide better response
    // Match various patterns: "LinkedIn profile ID", "profile ID", or just check for the ACo/ACw pattern
    const isProfileIdError = errorString.includes('linkedin profile id') || 
                             (errorString.includes('profile id') && errorString.includes('no conversation')) ||
                             (errorString.includes('could not find conversation') && errorString.includes('fsd_profile'));
    
    if (isProfileIdError) {
      // Extract the profile ID from the error message - try multiple patterns
      let profileId = null;
      const patterns = [
        /LinkedIn profile ID "([^"]+)"/i,
        /profile ID "([^"]+)"/i,
        /"([AC][ow][A-Z0-9_-]+)"/i, // Match ACo/ACw pattern
      ];
      
      for (const pattern of patterns) {
        const match = errorMessage.match(pattern);
        if (match && match[1]) {
          profileId = match[1];
          break;
        }
      }
      
      return res.status(404).json({
        success: false,
        error: 'No conversation found for this LinkedIn profile',
        message: 'You cannot send a message using a LinkedIn profile ID. You need an existing conversation_id.',
        details: {
          profileId,
          issue: 'The provided ID is a LinkedIn profile ID, not a conversation ID',
          solution: 'You need to use the conversation_id from an existing conversation, or start a conversation first',
        },
        help: {
          message: 'To send a message, you need an existing conversation. Options:',
          options: [
            '1. Use GET /api/v1/messages/profile/:profileId/conversation to find the conversation_id',
            '2. Use the conversation_id from webhook events (not the profile ID)',
            '3. Start a conversation first through LinkedIn or send a connection request with a message',
          ],
        },
        apiEndpoint: profileId ? `/api/v1/messages/profile/${profileId}/conversation` : null,
      });
    }

    // Handle specific error cases
    if (errorString.includes('no active linkedin account')) {
      return res.status(404).json({
        success: false,
        error: errorMessage,
      });
    }

    if (errorString.includes('unipile') && errorString.includes('not configured')) {
      return res.status(500).json({
        success: false,
        error: 'Server configuration error: Unipile credentials not configured',
      });
    }

    // Handle HTTP errors from external APIs
    if (error?.response?.status) {
      const status = error.response.status;
      const apiError = error.response.data || {};
      
      return res.status(status < 500 ? status : 500).json({
        success: false,
        error: apiError.message || apiError.error || errorMessage,
        details: apiError,
      });
    }

    // Generic error response
    res.status(500).json({
      success: false,
      error: errorMessage,
      ...(process.env.NODE_ENV === 'development' && {
        stack: error?.stack,
        details: error,
      }),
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
 * GET /api/v1/messages/profile/:profileId/conversation
 * Find conversation_id for a LinkedIn profile ID
 */
export async function getConversationByProfileId(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    const { profileId } = req.params;
    if (!profileId) {
      return res.status(400).json({
        success: false,
        error: 'profileId is required',
      });
    }

    // Check if it's a LinkedIn profile ID format
    const isLinkedInProfileId = /^AC[ow][A-Z0-9_-]+$/i.test(profileId);
    if (!isLinkedInProfileId) {
      return res.status(400).json({
        success: false,
        error: 'Invalid LinkedIn profile ID format. Should start with ACo or ACw',
      });
    }

    // Search webhooks for conversations with this profile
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
      take: 500,
    });

    const matchingWebhook = webhooks.find((w: any) => {
      const payload = w.payload as any;
      const object = payload?.object || payload?.data || payload;
      
      return (
        payload?.attendees?.some((a: any) => 
          a?.attendee_provider_id === profileId || 
          a?.attendee_id === profileId ||
          a?.id === profileId
        ) ||
        object?.attendees?.some((a: any) => 
          a?.attendee_provider_id === profileId || 
          a?.attendee_id === profileId ||
          a?.id === profileId
        ) ||
        object?.sender?.id === profileId ||
        object?.sender?.provider_id === profileId ||
        payload?.sender?.id === profileId ||
        object?.receiver?.id === profileId ||
        payload?.receiver?.id === profileId
      );
    });

    if (matchingWebhook) {
      const payload = matchingWebhook.payload as any;
      const object = payload?.object || payload?.data || payload;
      
      const conversationId = 
        object?.conversation_id || 
        payload?.conversation_id ||
        object?.chat_id ||
        payload?.chat_id ||
        object?.thread_id ||
        payload?.thread_id;

      return res.json({
        success: true,
        data: {
          profileId,
          conversationId,
          found: true,
          source: 'webhook',
        },
      });
    }

    // Try database lookup
    const prospect = await prisma.prospect.findFirst({
      where: {
        tenantId,
        OR: [
          { linkedInId: profileId },
          { linkedInUrl: { contains: profileId } },
        ],
      },
      include: {
        conversations: {
          take: 1,
          orderBy: { updatedAt: 'desc' },
        },
      },
    });

    if (prospect?.conversations?.[0]?.unipileThreadId) {
      return res.json({
        success: true,
        data: {
          profileId,
          conversationId: prospect.conversations[0].unipileThreadId,
          found: true,
          source: 'database',
        },
      });
    }

    // No conversation found
    return res.status(404).json({
      success: false,
      error: 'No conversation found for this profile',
      data: {
        profileId,
        found: false,
      },
      message: 'No existing conversation found. You need to start a conversation first.',
    });
  } catch (error: any) {
    console.error('❌ Error finding conversation by profile ID:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to find conversation',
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
