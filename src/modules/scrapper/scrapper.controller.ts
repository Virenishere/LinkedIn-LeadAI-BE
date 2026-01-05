import { Request, Response } from 'express';
import { scraperService } from './scrapper.service.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';

export async function startSalesNavScrape(req: Request, res: Response) {
  const user = (req as AuthRequest).user;

  const { accountId, filters, limit = 25 } = req.body;

  if (!accountId || !filters) {
    return res.status(400).json({
      success: false,
      message: 'Missing params (accountId or filters)',
    });
  }

  if (!user?.tenantId) {
    return res.status(401).json({
      success: false,
      message: 'User not authenticated',
    });
  }

  await scraperService.queueSalesNavScrapeFromFilters(user.tenantId, accountId, filters, limit);

  res.json({
    success: true,
    message: 'Sales Navigator scraping started',
  });
}

// import { Request, Response } from 'express';
// import { scraperService } from './scrapper.service.js';
// import { AuthRequest } from '../../middlewares/auth.middleware.js';

// /**
//  * Sales Navigator Scraper Controller
//  */

// /**
//  * POST /api/v1/scraper/search
//  * Search for LinkedIn profiles using Sales Navigator
//  * Body: {
//  *   accountId: string,
//  *   filters: {
//  *     jobTitles?: string,      // e.g., "CEO, CTO, Founder"
//  *     locations?: string,      // e.g., "United States, London"
//  *     companies?: string,       // e.g., "Microsoft, Google"
//  *     industries?: string,     // e.g., "Technology, Finance"
//  *     keywords?: string,        // e.g., "SaaS, AI"
//  *   },
//  *   limit?: number
//  * }
//  */
// export async function searchProfiles(req: Request, res: Response) {
//   try {
//     const user = (req as AuthRequest).user;
//     if (!user || !user.tenantId) {
//       return res.status(401).json({
//         success: false,
//         message: 'Unauthorized',
//       });
//     }

//     // Validate request body exists
//     if (!req.body || typeof req.body !== 'object') {
//       return res.status(400).json({
//         success: false,
//         message: 'Request body is required and must be a valid JSON object',
//       });
//     }

//     const accountId = req.body.accountId;
//     const filters = req.body.filters;
//     const limit = req.body.limit || 50;

//     if (!accountId) {
//       return res.status(400).json({
//         success: false,
//         message: 'accountId is required',
//       });
//     }

//     if (typeof accountId !== 'string') {
//       return res.status(400).json({
//         success: false,
//         message: 'accountId must be a string',
//       });
//     }

//     if (!filters || typeof filters !== 'object') {
//       return res.status(400).json({
//         success: false,
//         message: 'filters is required and must be an object',
//       });
//     }

//     if (!filters.jobTitles && !filters.locations && !filters.companies && !filters.industries && !filters.keywords) {
//       return res.status(400).json({
//         success: false,
//         message: 'At least one filter is required (jobTitles, locations, companies, industries, or keywords)',
//       });
//     }

//     const result = await scraperService.searchAndStoreProfiles(
//       user.tenantId,
//       accountId,
//       filters,
//       limit
//     );

//     // If search is unavailable, still return 200 but with a warning
//     const message = result.warning
//       ? result.warning
//       : `Found ${result.count} profiles, ${result.created} new prospects added`;

//     res.json({
//       success: true,
//       data: result,
//       message,
//       warning: result.warning,
//     });
//   } catch (error: any) {
//     console.error('Search profiles error:', error);
//     console.error('Error stack:', error.stack);

//     // Safely log request data
//     try {
//       console.error('Request body:', req.body);
//       console.error('Request method:', req.method);
//       console.error('Request headers content-type:', req.headers['content-type']);
//     } catch (logError) {
//       console.error('Error logging request data:', logError);
//     }

//     // Extract error message safely
//     let errorMessage = 'Failed to search profiles';
//     if (error) {
//       if (typeof error === 'string') {
//         errorMessage = error;
//       } else if (error.message) {
//         errorMessage = error.message;
//       } else if (error.toString) {
//         errorMessage = error.toString();
//       }
//     }

//     // Determine appropriate status code
//     let statusCode = 500;

//     // 400 Bad Request - validation errors
//     if (
//       errorMessage.includes('required') ||
//       errorMessage.includes('must be') ||
//       errorMessage.includes('is not defined') ||
//       errorMessage.includes('Cannot read')
//     ) {
//       statusCode = 400;
//     }
//     // 404 Not Found - feature not available or account not found
//     else if (
//       errorMessage.includes('not found') ||
//       errorMessage.includes('not available') ||
//       errorMessage.includes('404') ||
//       errorMessage.includes('endpoints failed')
//     ) {
//       statusCode = 404;
//     }
//     // 400 Bad Request - configuration/connection issues
//     else if (
//       errorMessage.includes('not configured') ||
//       errorMessage.includes('not connected') ||
//       errorMessage.includes('Sales Navigator')
//     ) {
//       statusCode = 400;
//     }

//     res.status(statusCode).json({
//       success: false,
//       message: errorMessage,
//     });
//   }
// }

// /**
//  * POST /api/v1/scraper/start
//  * Start a new scraping job (legacy - use /search instead)
//  */
// export async function startScraping(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { linkedInAccountId, searchUrl, keywords, location, companySize, industry, limit, campaignId } =
//       req.body;

//     if (!tenantId) {
//       return res.status(400).json({
//         success: false,
//         message: 'Tenant ID is required',
//       });
//     }

//     if (!linkedInAccountId) {
//       return res.status(400).json({
//         success: false,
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
//       success: false,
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
//       return res.status(400).json({
//         success: false,
//         message: 'Job ID is required'
//       });
//     }

//     const status = await scraperService.getJobStatus(jobId);

//     res.json({
//       success: true,
//       data: status,
//     });
//   } catch (error: any) {
//     console.error('Get job status error:', error);
//     res.status(404).json({
//       success: false,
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

//     if (!tenantId) {
//       return res.status(400).json({
//         success: false,
//         message: 'Tenant ID is required',
//       });
//     }

//     const history = await scraperService.getScrapingHistory(tenantId, limit);

//     res.json({
//       success: true,
//       data: history,
//     });
//   } catch (error: any) {
//     console.error('Get scraping history error:', error);
//     res.status(500).json({
//       success: false,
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
//       return res.status(400).json({
//         success: false,
//         message: 'Job ID is required'
//       });
//     }

//     const result = await scraperService.stopJob(jobId);

//     res.json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Stop job error:', error);
//     res.status(500).json({
//       success: false,
//       message: error.message || 'Failed to stop job',
//     });
//   }
// }
