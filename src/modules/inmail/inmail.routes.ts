import { Router } from 'express';
import { authMiddleware } from '../../middlewares/auth.middleware.js';
import {
  getInmailStats,
  getPendingGeneration,
  getInmailsToReview,
  getReadyToSend,
  getNeedingFollowUp,
  generateInmail,
  generateBatch,
  approveInmail,
  updateInmail,
  sendInmail,
  sendBatch,
  checkFollowUps,
  sendFollowUpInmail,
  getInmailProspect,
  regenerateInmail,
} from './inmail.controller.js';
import * as inmailWorkflowController from './inmail-workflow.controller.js';

/**
 * InMail Routes
 * 
 * Comprehensive routes for LinkedIn InMail automation workflow
 */

const router = Router();

// Apply auth middleware to all routes
router.use(authMiddleware());

// ================== WORKFLOW ENDPOINTS ==================

/**
 * POST /api/v1/inmail/detect-profile/:prospectId
 * Detect if profile is Open or Closed
 */
router.post('/detect-profile/:prospectId', inmailWorkflowController.detectProfileType);

/**
 * POST /api/v1/inmail/connection/:prospectId
 * Send connection request to Closed Profile
 */
router.post('/connection/:prospectId', inmailWorkflowController.sendConnectionRequest);

/**
 * GET /api/v1/inmail/workflow-stats
 * Get comprehensive workflow statistics
 */
router.get('/workflow-stats', inmailWorkflowController.getWorkflowStats);

/**
 * GET /api/v1/inmail/limit/:linkedInAccountId
 * Check daily InMail limit for account
 */
router.get('/limit/:linkedInAccountId', inmailWorkflowController.checkDailyLimit);

/**
 * POST /api/v1/inmail/trigger-automation
 * Manually trigger InMail automation cycle
 */
router.post('/trigger-automation', inmailWorkflowController.triggerAutomation);

/**
 * POST /api/v1/inmail/reset-limits
 * Manually reset daily InMail limits
 */
router.post('/reset-limits', inmailWorkflowController.resetLimits);

/**
 * GET /api/v1/inmail/follow-up-prospects
 * Get prospects needing 7-day follow-up InMail
 */
router.get('/follow-up-prospects', inmailWorkflowController.getFollowUpProspects);

/**
 * GET /api/v1/inmail/rejected-prospects
 * Get rejected prospects needing InMail
 */
router.get('/rejected-prospects', inmailWorkflowController.getRejectedProspects);

/**
 * GET /api/v1/inmail/inmail-follow-ups
 * Get InMails needing follow-up (no reply after 7 days)
 */
router.get('/inmail-follow-ups', inmailWorkflowController.getInMailFollowUps);

/**
 * POST /api/v1/inmail/generate-follow-up/:prospectId
 * Generate follow-up InMail content
 */
router.post('/generate-follow-up/:prospectId', inmailWorkflowController.generateFollowUpInMail);

// ================== GET Routes ==================

/**
 * GET /api/v1/inmail/stats
 * Get InMail statistics for dashboard
 */
router.get('/stats', getInmailStats);

/**
 * GET /api/v1/inmail/pending-generation
 * Get Open Profile prospects pending InMail generation
 */
router.get('/pending-generation', getPendingGeneration);

/**
 * GET /api/v1/inmail/to-review
 * Get InMails ready for review
 */
router.get('/to-review', getInmailsToReview);

/**
 * GET /api/v1/inmail/ready-to-send
 * Get InMails approved and ready to send
 */
router.get('/ready-to-send', getReadyToSend);

/**
 * GET /api/v1/inmail/needing-followup
 * Get InMails that need follow-up (sent > 7 days ago, no reply)
 */
router.get('/needing-followup', getNeedingFollowUp);

/**
 * GET /api/v1/inmail/prospect/:prospectId
 * Get InMail data (profile analysis + InMail subject/message) for a single prospect
 * 
 * IMPORTANT: This route must be placed AFTER all other GET routes to avoid route conflicts
 */
router.get('/prospect/:prospectId', async (req, res, next) => {
  console.log('[InMail Routes] Route /prospect/:prospectId matched');
  console.log('[InMail Routes] Prospect ID from params:', req.params.prospectId);
  next();
}, getInmailProspect);

// ================== POST Routes ==================

/**
 * POST /api/v1/inmail/generate/:prospectId
 * Generate InMail content for a specific prospect
 */
router.post('/generate/:prospectId', generateInmail);

/**
 * POST /api/v1/inmail/regenerate/:prospectId
 * Regenerate InMail content (subject + message) for a prospect
 */
router.post('/regenerate/:prospectId', regenerateInmail);

/**
 * POST /api/v1/inmail/generate-batch
 * Trigger batch InMail generation for all pending Open Profile prospects
 */
router.post('/generate-batch', generateBatch);

/**
 * POST /api/v1/inmail/approve/:prospectId
 * Approve an InMail and mark it ready to send
 */
router.post('/approve/:prospectId', approveInmail);

/**
 * POST /api/v1/inmail/send/:prospectId
 * Send a single InMail
 * IMPORTANT: This route must be placed BEFORE /prospect/:prospectId to avoid route conflicts
 */
router.post('/send/:prospectId', (req, res, next) => {
  console.log('[InMail Routes] Route /send/:prospectId matched');
  console.log('[InMail Routes] Method:', req.method);
  console.log('[InMail Routes] Prospect ID from params:', req.params.prospectId);
  next();
}, sendInmail);

/**
 * POST /api/v1/inmail/send-batch
 * Trigger batch InMail sending for all ready-to-send InMails
 */
router.post('/send-batch', sendBatch);

/**
 * POST /api/v1/inmail/followup-check
 * Trigger follow-up check for InMails sent > 7 days ago
 */
router.post('/followup-check', checkFollowUps);

/**
 * POST /api/v1/inmail/send-followup/:prospectId
 * Generate and send a follow-up InMail
 */
router.post('/send-followup/:prospectId', sendFollowUpInmail);

// ================== PUT Routes ==================

/**
 * PUT /api/v1/inmail/update/:prospectId
 * Update InMail content (for manual edits)
 */
router.put('/update/:prospectId', updateInmail);

export default router;

