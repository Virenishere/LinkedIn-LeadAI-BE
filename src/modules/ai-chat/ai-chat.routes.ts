import { Router } from 'express';
import { aiChatController } from './ai-chat.controller.js';
import { aiMessagingController } from './ai-messaging.controller.js';
import { authMiddleware } from '../../middlewares/auth.middleware.js';

const router = Router();

// All routes require authentication
router.use(authMiddleware(true));

/**
 * GET /api/v1/ai-chat
 * Get all AI chats for the tenant
 */
router.get('/', (req, res) => aiChatController.getChats(req, res));

/**
 * POST /api/v1/ai-chat
 * Create a new AI chat
 */
router.post('/', (req, res) => aiChatController.createChat(req, res));

/**
 * PATCH /api/v1/ai-chat/:chatId
 * Update chat configuration (initialPrompt, followUpDays)
 */
router.patch('/:chatId', (req, res) => aiChatController.updateChat(req, res));

/**
 * POST /api/v1/ai-chat/:chatId/send-meeting-link
 * Send meeting link and close chat
 */
router.post('/:chatId/send-meeting-link', (req, res) => aiChatController.sendMeetingLink(req, res));

/**
 * POST /api/v1/ai-chat/:chatId/send-follow-up
 * Manually trigger a follow-up
 */
router.post('/:chatId/send-follow-up', (req, res) => aiChatController.sendFollowUp(req, res));

/**
 * POST /api/v1/ai-chat/create-missing
 * Create AI chats for all connected prospects that don't have one
 * Useful for fixing manually connected users or missed webhooks
 */
router.post('/create-missing', (req, res) => aiChatController.createMissingChats(req, res));

/**
 * POST /api/v1/ai-chat/sync-connections
 * Sync all followers/connections from LinkedIn
 */
router.post('/sync-connections', (req, res) => aiMessagingController.syncConnections(req, res));

/**
 * POST /api/v1/ai-chat/send-to-all
 * Send AI messages to all connected prospects
 */
router.post('/send-to-all', (req, res) => aiMessagingController.sendToAll(req, res));

/**
 * GET /api/v1/ai-chat/dashboard
 * Get all AI messages for dashboard
 */
router.get('/dashboard', (req, res) => aiMessagingController.getDashboard(req, res));

export default router;
