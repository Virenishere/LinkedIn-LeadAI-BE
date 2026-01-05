import { Router } from 'express';
import { authenticateToken } from '../../middlewares/auth.middleware.js';
import { 
  sendConnectionRequest, 
  sendBulkConnections, 
  getConnectionStats,
  getConnectionStatus 
} from './connection.controller.js';

const router = Router();

// All routes require authentication
router.use(authenticateToken);

// Send single connection request
router.post('/send', sendConnectionRequest);

// Send bulk connection requests
router.post('/bulk', sendBulkConnections);

// Get connection stats (supports ?accountId=xxx query param)
router.get('/stats', getConnectionStats);

// Get connection status (legacy)
router.get('/status', getConnectionStatus);

export default router;