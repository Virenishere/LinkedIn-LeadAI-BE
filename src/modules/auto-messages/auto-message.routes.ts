// auto-message.routes.ts
import { Router } from 'express';
import { authMiddleware } from '../../middlewares/auth.middleware.js';
import { autoMessageController } from './auto-message.controller.js';

const router = Router();

/**
 * Auto-message routes
 * All routes require authentication
 */

// Process new followers automatically
router.post('/process', authMiddleware, (req, res) =>
  autoMessageController.processNewFollowers(req, res),
);

// Send broadcast message to all followers who haven't received a welcome message
router.post('/send-to-followers', authMiddleware, (req, res) =>
  autoMessageController.sendToFollowers(req, res),
);

// Send individual message to a specific contact
router.post('/send-individual', authMiddleware, (req, res) =>
  autoMessageController.sendIndividualMessage(req, res),
);

// Get auto-message status
router.get('/status', authMiddleware, (req, res) => autoMessageController.getStatus(req, res));

export default router;
