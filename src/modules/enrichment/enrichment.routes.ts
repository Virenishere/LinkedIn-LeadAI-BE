import { Router } from 'express';
import { authMiddleware } from '../../middlewares/auth.middleware.js';
import * as enrichmentController from './enrichment.controller.js';

const router = Router();

// All routes require authentication
router.use(authMiddleware());

/**
 * POST /api/v1/enrichment/accepted-connections
 * Step 3: Manually trigger enrichment of accepted connections
 * Fetches attendee_id from Unipile for prospects with status ACCEPTED_REQUEST
 */
router.post('/accepted-connections', enrichmentController.enrichAcceptedConnections);

/**
 * POST /api/v1/enrichment/enrich
 * Trigger enrichment for a prospect
 */
router.post('/enrich', enrichmentController.enrichProspect);

/**
 * POST /api/v1/enrichment/batch
 * Batch enrich multiple prospects
 */
router.post('/batch', enrichmentController.batchEnrich);

// ============================================================================
// Step 6: AI Profile Analysis Endpoints
// ============================================================================

/**
 * POST /api/v1/enrichment/profile-analysis
 * Step 6: Manually trigger AI profile analysis
 * Analyzes profiles with Status = IN_PIPELINE that don't have analysis yet
 */
router.post('/profile-analysis', enrichmentController.triggerAIProfileAnalysis);

/**
 * POST /api/v1/enrichment/profile-analysis/:prospectId
 * Step 6: Analyze a single prospect by ID
 */
router.post('/profile-analysis/:prospectId', enrichmentController.analyzeProspectProfile);

/**
 * GET /api/v1/enrichment/pending-analysis
 * Step 6: Get list of prospects pending AI analysis
 */
router.get('/pending-analysis', enrichmentController.getPendingAnalysis);

export default router;
