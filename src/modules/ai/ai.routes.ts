import { Router } from 'express';
import { authMiddleware } from '../../middlewares/auth.middleware.js';
import * as aiController from './ai.controller.js';

const router = Router();

// All routes require authentication
router.use(authMiddleware());

/**
 * POST /api/v1/ai/analyze-profile
 * Analyze prospect profile with AI
 */
router.post('/analyze-profile', aiController.analyzeProfile);

/**
 * POST /api/v1/ai/generate-message
 * Generate personalized message with AI
 */
router.post('/generate-message', aiController.generateMessage);

/**
 * POST /api/v1/ai/analyze-reply
 * Analyze prospect reply sentiment
 */
router.post('/analyze-reply', aiController.analyzeReply);

/**
 * POST /api/v1/ai/batch-analyze
 * Batch analyze multiple prospects
 */
router.post('/batch-analyze', aiController.batchAnalyze);

/**
 * POST /api/v1/ai/analyze-conversation
 * Analyze entire conversation with AI
 *
 * Body: { chatId: string }
 *
 * Returns: Full conversation analysis including sentiment, topics, stage, and actions
 */
router.post('/analyze-conversation', aiController.analyzeConversation);

/**
 * POST /api/v1/ai/generate-reply
 * Generate AI reply based on conversation context
 *
 * Body: {
 *   chatId: string,
 *   tone?: 'CASUAL' | 'PROFESSIONAL' | 'FRIENDLY',
 *   additionalContext?: string
 * }
 *
 * Returns: AI-generated contextual reply
 */
router.post('/generate-reply', aiController.generateReply);

/**
 * POST /api/v1/ai/scrape-all-conversations
 * Scrape and analyze all conversations for the authenticated user
 *
 * Body: { limit?: number } (default: 100, max: 500)
 *
 * Returns: Analysis of all conversations
 */
router.post('/scrape-all-conversations', aiController.scrapeAllConversations);

/**
 * POST /api/v1/ai/batch-generate-replies
 * Generate AI replies for multiple conversations at once
 *
 * Body: {
 *   chatIds: string[],
 *   tone?: 'CASUAL' | 'PROFESSIONAL' | 'FRIENDLY'
 * }
 *
 * Returns: Array of generated replies with success status for each
 */
router.post('/batch-generate-replies', aiController.batchGenerateReplies);

/**
 * GET /api/v1/ai/conversation-insights/:chatId
 * Get cached conversation insights if available
 *
 * Params: chatId
 *
 * Returns: Cached insights or 404 if not available
 */
// router.get('/conversation-insights/:chatId', aiController.getConversationInsights);

/**
 * POST /api/v1/ai/suggest-followup
 * Get AI suggestions for follow-up timing and content
 *
 * Body: { chatId: string }
 *
 * Returns: Timing recommendation, reason, and suggested message
 */
// router.post('/suggest-followup', aiController.suggestFollowup);

/**
 * POST /api/v1/ai/optimize-message
 * Optimize/improve an existing message draft
 *
 * Body: {
 *   message: string,
 *   tone?: 'CASUAL' | 'PROFESSIONAL' | 'FRIENDLY',
 *   context?: string
 * }
 *
 * Returns: Original and optimized message versions
 */
// router.post('/optimize-message', aiController.optimizeMessage);

/**
 * GET /api/v1/ai/stats
 * Get AI usage statistics for the tenant
 *
 * Query: month? (format: YYYY-MM, defaults to current month)
 *
 * Returns: Usage statistics including request count
 */
// router.get('/stats', aiController.getAIStats);

// ============================================================================
// STEP 7: AI Message Generation Routes
// ============================================================================

/**
 * POST /api/v1/ai/step7/trigger
 * Manually trigger Step 7 message generation for all pending prospects
 * 
 * This will:
 * 1. Find all prospects with status=ACCEPTED_REQUEST, hasReplied=false, has profileSummary
 * 2. Generate 6 AI messages for each (Message 1.1, 2, 3 + alternatives)
 * 3. Update status to READY_TO_SEND
 * 
 * Returns: { success, message, data: { processed, generated, failed, errors } }
 */
router.post('/step7/trigger', aiController.triggerStep7MessageGeneration);

/**
 * POST /api/v1/ai/step7/generate/:prospectId
 * Generate messages for a single prospect
 * 
 * Params: prospectId
 * 
 * Returns: { success, message, messages: { message1, message2, message3 } }
 */
router.post('/step7/generate/:prospectId', aiController.generateStep7MessagesForProspect);

/**
 * GET /api/v1/ai/step7/pending
 * Get prospects pending message generation
 * 
 * Query: limit? (default: 50)
 * 
 * Returns: { success, data: { total, prospects } }
 */
router.get('/step7/pending', aiController.getStep7PendingProspects);

/**
 * GET /api/v1/ai/step7/ready-to-send
 * Get prospects with generated messages ready to send
 * 
 * Query: limit? (default: 50)
 * 
 * Returns: { success, data: { total, prospects } }
 */
router.get('/step7/ready-to-send', aiController.getStep7ReadyToSend);

/**
 * POST /api/v1/ai/generate-keywords
 * Generate AI keywords based on partner types for LinkedIn targeting
 *
 * Body: {
 *   partnerTypes: string[]
 * }
 *
 * Returns: { success: true, data: { keywords: string[] } }
 */
router.post('/generate-keywords', aiController.generateKeywords);

export default router;
