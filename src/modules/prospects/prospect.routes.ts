import { Router } from 'express';
import { authenticateToken } from '../../middlewares/auth.middleware.js';
import { getProspects, getProspectsWithMessages, getProspectsWithTracking, getProspectThread, updateProspectStatus, updateProspect, getProspect, getCatchupProspects, fixInmailReplies } from './prospect.controller.js';
import * as automationController from './prospect-automation.controller.js';

const router = Router();

router.get('/', authenticateToken, getProspects);

/**
 * GET /api/v1/prospects/:id
 * Get single prospect by ID
 */
router.get('/:id', authenticateToken, getProspect);

/**
 * GET /api/v1/prospects/with-messages
 * Get all prospects who have received messages
 */
router.get('/with-messages', getProspectsWithMessages);

/**
 * GET /api/v1/prospects/tracking
 * Get prospects with Step 1 tracking data (message counts, thread, follow-up dates)
 * This endpoint is specifically for verifying the Step 1 implementation
 */
router.get('/tracking', authenticateToken, getProspectsWithTracking);

/**
 * GET /api/v1/prospects/catchup
 * Get catchup prospects (prospects with pending catchup anniversaries)
 */
router.get('/catchup', authenticateToken, getCatchupProspects);

/**
 * POST /api/v1/prospects/fix-inmail-replies
 * Fix prospects that have InMail replies but don't have inmailReplied flag set
 * This is a one-time fix for existing data
 */
router.post('/fix-inmail-replies', authenticateToken, fixInmailReplies);

/**
 * GET /api/v1/prospects/:id/thread
 * Get the full conversation thread for a specific prospect
 */
router.get('/:id/thread', authenticateToken, getProspectThread);

/**
 * PATCH /api/v1/prospects/:id/status
 * Update prospect status (for Kanban board)
 */
router.patch('/:id/status', authenticateToken, updateProspectStatus);

/**
 * PATCH /api/v1/prospects/:id
 * Update prospect fields (e.g., adjustedMessage1 for catchup wishes)
 */
router.patch('/:id', authenticateToken, updateProspect);

// ============================================================================
// AUTOMATION LIFECYCLE ROUTES
// ============================================================================

/**
 * GET /api/v1/prospects/:prospectId/automation-status
 * Get automation status for a prospect
 */
router.get('/:prospectId/automation-status', authenticateToken, automationController.getAutomationStatus);

/**
 * POST /api/v1/prospects/:prospectId/automation/pause
 * Pause automation for a prospect
 */
router.post('/:prospectId/automation/pause', authenticateToken, automationController.pauseAutomation);

/**
 * POST /api/v1/prospects/:prospectId/automation/resume
 * Resume automation for a prospect
 */
router.post('/:prospectId/automation/resume', authenticateToken, automationController.resumeAutomation);

/**
 * POST /api/v1/prospects/:prospectId/automation/force-send
 * Force send a message immediately
 */
router.post('/:prospectId/automation/force-send', authenticateToken, automationController.forceSendMessage);

/**
 * POST /api/v1/prospects/:prospectId/automation/reschedule
 * Reschedule follow-up
 */
router.post('/:prospectId/automation/reschedule', authenticateToken, automationController.rescheduleFollowUp);

/**
 * POST /api/v1/prospects/:prospectId/automation/approve-review
 * Approve review and resume automation
 */
router.post('/:prospectId/automation/approve-review', authenticateToken, automationController.approveReview);

/**
 * PUT /api/v1/prospects/:prospectId/lead-status
 * Change lead status
 */
router.put('/:prospectId/lead-status', authenticateToken, automationController.changeLeadStatus);

/**
 * GET /api/v1/prospects/automation/stats
 * Get bulk automation statistics
 */
router.get('/automation/stats', authenticateToken, automationController.getAutomationStats);

export default router;

// import { Router } from 'express';
// import { authMiddleware } from '../../middlewares/auth.middleware.js';
// import * as prospectController from './prospect.controller.js';

// const router = Router();

// // All routes require authentication
// router.use(authMiddleware(true));

// /**
//  * GET /api/v1/prospects
//  * List prospects with filters
//  * Query params: ?accountId=xxx&status=xxx&limit=50&page=1
//  */
// router.get('/', prospectController.listProspects);

// /**
//  * GET /api/v1/prospects/stats
//  * Get prospect statistics
//  */
// router.get('/stats', prospectController.getProspectStats);

// /**
//  * GET /api/v1/prospects/:id
//  * Get single prospect
//  */
// router.get('/:id', prospectController.getProspect);

// /**
//  * POST /api/v1/prospects
//  * Create prospect manually
//  */
// router.post('/', prospectController.createProspect);

// /**
//  * POST /api/v1/prospects/bulk-import
//  * Bulk import prospects from CSV
//  */
// router.post('/bulk-import', prospectController.bulkImport);

// /**
//  * POST /api/v1/prospects/:id/enrich
//  * Trigger AI enrichment for prospect
//  */
// router.post('/:id/enrich', prospectController.enrichProspect);

// /**
//  * PATCH /api/v1/prospects/:id
//  * Update prospect
//  */
// router.patch('/:id', prospectController.updateProspect);

// /**
//  * DELETE /api/v1/prospects/:id
//  * Delete prospect
//  */
// router.delete('/:id', prospectController.deleteProspect);

// export default router;
