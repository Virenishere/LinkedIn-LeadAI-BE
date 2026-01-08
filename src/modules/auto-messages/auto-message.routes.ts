// auto-message.routes.ts
import { Router, Request, Response } from 'express';
import { authMiddleware } from '../../middlewares/auth.middleware.js';
import { autoMessageController } from './auto-message.controller.js';

const router = Router();

/**
 * Auto-message routes
 * All routes require authentication
 */

// Process new followers automatically
router.post('/process', authMiddleware, (req: Request, res: Response) =>
  autoMessageController.processNewFollowers(req, res),
);

// Send broadcast message to all followers who haven't received a welcome message
router.post('/send-to-followers', authMiddleware, (req: Request, res: Response) =>
  autoMessageController.sendToFollowers(req, res),
);

// Send individual message to a specific contact
router.post('/send-individual', authMiddleware, (req: Request, res: Response) =>
  autoMessageController.sendIndividualMessage(req, res),
);

// Get auto-message status
router.get('/status', authMiddleware, (req: Request, res: Response) => autoMessageController.getStatus(req, res));

export default router;
