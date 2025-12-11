// import { Router } from 'express';
// import { authMiddleware } from '../../middlewares/auth.middleware.js';
// import * as connectionController from '../../modules/connections/connection.controller.js';

// const router = Router();

// // All routes require authentication
// router.use(authMiddleware());

// /**
//  * POST /api/v1/connections/send
//  * Send connection request to a prospect
//  */
// router.post('/send', connectionController.sendConnectionRequest);

// /**
//  * POST /api/v1/connections/bulk-send
//  * Send bulk connection requests
//  */
// router.post('/bulk-send', connectionController.sendBulkConnections);

// /**
//  * GET /api/v1/connections/status
//  * Get connection status and metrics
//  */
// router.get('/status', connectionController.getConnectionStatus);

// /**
//  * POST /api/v1/connections/sync-accepted
//  * Manually sync accepted connections
//  */
// router.post('/sync-accepted', connectionController.syncAcceptedConnections);

// export default router;
