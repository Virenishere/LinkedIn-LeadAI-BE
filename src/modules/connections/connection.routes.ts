import { Router } from 'express';
import { authenticateToken } from '../../middlewares/auth.middleware.js';
import { 
  sendConnectionRequest, 
  sendBulkConnections, 
  getConnectionStats,
  getConnectionStatus,
  syncAcceptedConnections,
} from './connection.controller.js';

const router = Router();

// All routes require authentication
router.use(authenticateToken);

// Send single connection request
router.post('/send', sendConnectionRequest);

// Send bulk connection requests
router.post('/bulk', sendBulkConnections);

// Step 5: Sync accepted connections (manual trigger)
// POST /api/v1/connections/sync
// Body: { linkedInAccountId?: string } - optional, syncs all accounts if not provided
router.post('/sync', syncAcceptedConnections);

// Get connection stats (supports ?accountId=xxx query param)
router.get('/stats', getConnectionStats);

// Get connection status (legacy)
router.get('/status', getConnectionStatus);

export default router;