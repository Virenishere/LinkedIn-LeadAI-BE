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
} from './inmail.controller.js';

/**
 * Step 9: InMail Routes
 * 
 * All routes for managing InMails to Open Profile prospects
 */

const router = Router();

// Apply auth middleware to all routes
router.use(authMiddleware);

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

// ================== POST Routes ==================

/**
 * POST /api/v1/inmail/generate/:prospectId
 * Generate InMail content for a specific prospect
 */
router.post('/generate/:prospectId', generateInmail);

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
 */
router.post('/send/:prospectId', sendInmail);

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

