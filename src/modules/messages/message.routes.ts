import { Router } from 'express';
import { authMiddleware } from '../../middlewares/auth.middleware.js';
import { messageLimiter } from '../../middlewares/rateLimit.middleware.js';
import * as messagesController from './message.controller.js';
import * as browserMessageController from './browser-message.controller.js';

const router = Router();

// All routes require authentication
router.use(authMiddleware());

// Apply lenient rate limiter for message routes
router.use(messageLimiter);


/**
 * POST /api/v1/messages/send
 * Send a message to a LinkedIn conversation (existing conversation only)
 *
 * Body: {
 *   messageId: string,  // Required - can be a messageId or chatId (will be resolved to conversation_id)
 *   message: string
 * }
 *
 * Returns: Unipile API response
 */
router.post('/send', messagesController.sendMessage);

/**
 * POST /api/v1/messages/send-browser
 * Send a FIRST-TIME message using browser automation (Playwright)
 * Use when Unipile API returns 404 (no existing conversation)
 *
 * Body: {
 *   profileUrl?: string,  // LinkedIn profile URL
 *   profileId?: string,   // LinkedIn profile ID (ACo...)
 *   message?: string,     // Message to send
 *   generateAI?: boolean  // Generate AI message instead
 * }
 *
 * Returns: Success status
 */
router.post('/send-browser', browserMessageController.sendBrowserMessage);

/**
 * POST /api/v1/messages/send-welcome-batch
 * Send AI-generated welcome messages to multiple new connections (browser automation)
 *
 * Body: {
 *   profileIds: string[],  // Array of LinkedIn profile IDs
 *   customPrompt?: string  // Optional custom AI prompt
 * }
 *
 * Returns: Batch results
 */
router.post('/send-welcome-batch', browserMessageController.sendWelcomeBatch);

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
 * GET /api/v1/messages/profile/:profileId/conversation
 * Find conversation_id for a LinkedIn profile ID
 *
 * Returns: conversation_id if found, or 404 if no conversation exists
 */
router.get('/profile/:profileId/conversation', messagesController.getConversationByProfileId);

/**
 * GET /api/v1/messages/chat/:chatId/info
 * Get conversation info for a chatId (helps debug conversation_id issues)
 *
 * Returns: Conversation details from webhooks
 */
router.get('/chat/:chatId/info', messagesController.getChatInfo);

/**
 * GET /api/v1/messages/browser-session-status
 * Check if LinkedIn browser session is available and valid
 *
 * Returns: Session status and details
 */
router.get('/browser-session-status', browserMessageController.checkBrowserSessionStatus);

export default router;
