// import { Request, Response } from 'express';
// import { scraperService } from './scrapper.service.js';
// import { AuthRequest } from '../../middlewares/auth.middleware.js';

// /**
//  * Sales Navigator Scraper Controller
//  */

// /**
//  * POST /api/v1/scraper/start
//  * Start a new scraping job
//  */
// export async function startScraping(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { linkedInAccountId, searchUrl, keywords, location, companySize, industry, limit, campaignId } =
//       req.body;

//     if (!linkedInAccountId) {
//       return res.status(400).json({
//         error: 'Bad Request',
//         message: 'linkedInAccountId is required',
//       });
//     }

//     const result = await scraperService.startScraping(tenantId, linkedInAccountId, {
//       searchUrl,
//       keywords,
//       location,
//       companySize,
//       industry,
//       limit,
//       campaignId,
//     });

//     res.status(202).json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Start scraping error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to start scraping job',
//     });
//   }
// }

// /**
//  * GET /api/v1/scraper/status/:jobId
//  * Get scraping job status
//  */
// export async function getJobStatus(req: Request, res: Response) {
//   try {
//     const { jobId } = req.params;
    
//     if (!jobId) {
//       return res.status(400).json({ error: 'Bad Request', message: 'Job ID is required' });
//     }

//     const status = await scraperService.getJobStatus(jobId);

//     res.json({
//       success: true,
//       data: status,
//     });
//   } catch (error: any) {
//     console.error('Get job status error:', error);
//     res.status(404).json({
//       error: 'Not Found',
//       message: error.message || 'Job not found',
//     });
//   }
// }

// /**
//  * GET /api/v1/scraper/history
//  * Get scraping history
//  */
// export async function getScrapingHistory(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const limit = parseInt(req.query.limit as string) || 10;

//     const history = await scraperService.getScrapingHistory(tenantId, limit);

//     res.json({
//       success: true,
//       data: history,
//     });
//   } catch (error: any) {
//     console.error('Get scraping history error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to get scraping history',
//     });
//   }
// }

// /**
//  * POST /api/v1/scraper/stop/:jobId
//  * Stop/cancel a scraping job
//  */
// export async function stopJob(req: Request, res: Response) {
//   try {
//     const { jobId } = req.params;
    
//     if (!jobId) {
//       return res.status(400).json({ error: 'Bad Request', message: 'Job ID is required' });
//     }

//     const result = await scraperService.stopJob(jobId);

//     res.json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Stop job error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to stop job',
//     });
//   }
// }
