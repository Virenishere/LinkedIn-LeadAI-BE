import { Router } from 'express';
import { authenticateToken } from '../../middlewares/auth.middleware.js';
import { getProspects, getProspectsWithMessages, getProspectsWithTracking, getProspectThread } from './prospect.controller.js';

const router = Router();

router.get('/', authenticateToken, getProspects);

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
 * GET /api/v1/prospects/:id/thread
 * Get the full conversation thread for a specific prospect
 */
router.get('/:id/thread', authenticateToken, getProspectThread);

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
