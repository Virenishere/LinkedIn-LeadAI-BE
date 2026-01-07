import { Router } from 'express';
import { authMiddleware } from '../../middlewares/auth.middleware.js';
import { messageLimiter } from '../../middlewares/rateLimit.middleware.js';
import * as messagesController from './message.controller.js';

const router = Router();

// All routes require authentication
router.use(authMiddleware());

// Apply lenient rate limiter for message routes
router.use(messageLimiter);


/**
 * POST /api/v1/messages/send
 * Send a message to a LinkedIn conversation
 *
 * Body: {
 *   chatId: string,
 *   message: string
 * }
 *
 * Returns: Unipile API response
 */
router.post('/send', messagesController.sendMessage);

/**
 * GET /api/v1/messages/history/:chatId
 * Get message history for a conversation
 *
 * Params: chatId
 * Query: limit? (default: 50, max: 200)
 *
 * Returns: Array of webhook events for this conversation
 */
router.get('/history/:chatId', messagesController.getMessageHistory);

/**
 * GET /api/v1/messages/chats
 * Get all active chats for the tenant
 *
 * Returns: List of active chat conversations
 */
router.get('/chats', messagesController.getActiveChats);

/**
 * GET /api/v1/messages/chat/:chatId/info
 * Get conversation info for a chatId (helps debug conversation_id issues)
 *
 * Returns: Conversation details from webhooks
 */
router.get('/chat/:chatId/info', messagesController.getChatInfo);

export default router;
