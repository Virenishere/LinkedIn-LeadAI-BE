import { Router } from 'express';
import { authMiddleware } from '../../middlewares/auth.middleware.js';
import { messageLimiter } from '../../middlewares/rateLimit.middleware.js';
import * as messagesController from './message.controller.js';
import * as browserMessageController from './browser-message.controller.js';
import * as messageTrackingController from './message-tracking.controller.js';
import {
  triggerMessageSending,
  getMessageSendingStats,
  getProspectsPendingMessages,
} from '../../crons/process-message-sending.js';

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

// ============================================================================
// Message Tracking Panel Endpoints
// ============================================================================

/**
 * GET /api/v1/messages/tracking
 * Get message tracking data for all prospects
 * Query params: ?status=xxx&leadStatus=xxx&followUpStage=xxx&limit=50&offset=0&search=xxx
 *
 * Returns: List of prospects with message automation status
 */
router.get('/tracking', messageTrackingController.getMessageTracking);

/**
 * GET /api/v1/messages/tracking/:prospectId
 * Get detailed message tracking for a specific prospect
 *
 * Returns: Prospect details with message history and timeline
 */
router.get('/tracking/:prospectId', messageTrackingController.getProspectMessageTracking);

// ============================================================================
// STEP 8: Message Dispatcher Endpoints
// ============================================================================

/**
 * POST /api/v1/messages/step8/trigger
 * Manually trigger Step 8 message sending automation
 * Sends first, second, and third messages to eligible prospects
 *
 * Returns: Processing results
 */
router.post('/step8/trigger', async (req, res) => {
  try {
    const tenantId = (req as any).user?.tenantId;
    const result = await triggerMessageSending(tenantId);
    
    if (!result.success) {
      return res.status(400).json(result);
    }
    
    return res.json(result);
  } catch (error: any) {
    console.error('[Step 8 API] Error triggering message sending:', error.message);
    return res.status(500).json({
      success: false,
      message: `Failed to trigger message sending: ${error.message}`,
    });
  }
});

/**
 * GET /api/v1/messages/step8/stats
 * Get Step 8 message sending statistics
 * 
 * Returns: {
 *   readyToSend: number,       // Prospects ready for first message
 *   pendingSecondMessage: number, // Due for second message
 *   pendingThirdMessage: number,  // Due for third message
 *   sentToday: number,         // Messages sent today
 *   dailyLimit: number         // Daily message limit
 * }
 */
router.get('/step8/stats', async (req, res) => {
  try {
    const tenantId = (req as any).user?.tenantId;
    
    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Tenant ID not found',
      });
    }
    
    const stats = await getMessageSendingStats(tenantId);
    
    return res.json({
      success: true,
      data: stats,
    });
  } catch (error: any) {
    console.error('[Step 8 API] Error getting stats:', error.message);
    return res.status(500).json({
      success: false,
      message: `Failed to get stats: ${error.message}`,
    });
  }
});

/**
 * GET /api/v1/messages/step8/pending/:messageType
 * Get list of prospects pending a specific message type
 * 
 * Params:
 *   messageType: 'first' | 'second' | 'third'
 * 
 * Query:
 *   limit?: number (default: 50)
 * 
 * Returns: Array of prospects with their details
 */
router.get('/step8/pending/:messageType', async (req, res) => {
  try {
    const tenantId = (req as any).user?.tenantId;
    const { messageType } = req.params;
    const limit = parseInt(req.query.limit as string) || 50;
    
    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Tenant ID not found',
      });
    }
    
    if (!['first', 'second', 'third'].includes(messageType)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid message type. Must be: first, second, or third',
      });
    }
    
    const prospects = await getProspectsPendingMessages(
      tenantId,
      messageType as 'first' | 'second' | 'third',
      limit
    );
    
    return res.json({
      success: true,
      data: {
        messageType,
        count: prospects.length,
        prospects,
      },
    });
  } catch (error: any) {
    console.error('[Step 8 API] Error getting pending prospects:', error.message);
    return res.status(500).json({
      success: false,
      message: `Failed to get pending prospects: ${error.message}`,
    });
  }
});

export default router;
