// import { Router } from 'express';
// import { authMiddleware } from '../../middlewares/auth.middleware.js';
// import * as scraperController from '../../modules/scrapper/scrapper.controller.js';

// const router = Router();

// // All routes require authentication
// router.use(authMiddleware());

// /**
//  * POST /api/v1/scraper/start
//  * Start Sales Navigator scraping job
//  */
// router.post('/start', scraperController.startScraping);

// /**
//  * GET /api/v1/scraper/status/:jobId
//  * Get scraping job status
//  */
// router.get('/status/:jobId', scraperController.getJobStatus);

// /**
//  * GET /api/v1/scraper/history
//  * Get scraping history
//  */
// router.get('/history', scraperController.getScrapingHistory);

// /**
//  * POST /api/v1/scraper/stop/:jobId
//  * Stop/cancel a scraping job
//  */
// router.post('/stop/:jobId', scraperController.stopJob);

// export default router;
