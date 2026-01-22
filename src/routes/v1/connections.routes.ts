import { Router } from 'express';
import { authenticateToken } from '../../middlewares/auth.middleware.js';
import * as connectionController from '../../modules/connections/connection.controller.js';

const router = Router();

// All routes require authentication
router.use(authenticateToken);

/**
 * POST /api/v1/connections/send
 * Send connection request to a prospect
 */
router.post('/send', connectionController.sendConnectionRequest);

/**
 * POST /api/v1/connections/bulk
 * Send bulk connection requests
 */
router.post('/bulk', connectionController.sendBulkConnections);

/**
 * GET /api/v1/connections/stats
 * Get connection stats with optional accountId query param
 */
router.get('/stats', connectionController.getConnectionStats);

/**
 * GET /api/v1/connections/status
 * Get connection status and metrics (legacy)
 */
router.get('/status', connectionController.getConnectionStatus);

/**
 * POST /api/v1/connections/sync
 * Manually trigger sync of accepted connections from LinkedIn
 * Uses /users/relations endpoint to detect all accepted connections
 */
router.post('/sync', connectionController.syncAcceptedConnections);

/**
 * POST /api/v1/connections/generate-message/:prospectId
 * Generate AI-powered connection request message
 */
router.post('/generate-message/:prospectId', connectionController.generateConnectionRequestMessage);

/**
 * PUT /api/v1/connections/message/:prospectId
 * Update connection request message
 */
router.put('/message/:prospectId', connectionController.updateConnectionRequestMessage);

export default router;

