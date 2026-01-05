// import { Router } from 'express';
// import { authMiddleware } from '../../middlewares/auth.middleware.js';
// import * as sequencerController from '../../modules/sequencer/sequencer.controller.js';

// const router = Router();

// // All routes require authentication
// router.use(authMiddleware());

// /**
//  * POST /api/v1/sequencer/start
//  * Start message sequence for a prospect
//  */
// router.post('/start', sequencerController.startSequence);

// /**
//  * POST /api/v1/sequencer/pause
//  * Pause message sequence
//  */
// router.post('/pause', sequencerController.pauseSequence);

// /**
//  * POST /api/v1/sequencer/resume
//  * Resume message sequence
//  */
// router.post('/resume', sequencerController.resumeSequence);

// /**
//  * GET /api/v1/sequencer/status/:prospectId
//  * Get sequence status for a prospect
//  */
// router.get('/status/:prospectId', sequencerController.getSequenceStatus);

// export default router;
