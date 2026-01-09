import { Request, Response } from 'express';
import { enrichmentQueue } from '../../queues/enrichment.queue.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { triggerEnrichment } from '../../crons/enrich-accepted-connections.js';
import { 
  triggerProfileAnalysis, 
  analyzeProspectById, 
  getProspectsPendingAnalysis 
} from '../../crons/process-ai-profile-analysis.js';

/**
 * Enrichment Controller
 * Handles prospect enrichment requests
 */

/**
 * POST /api/v1/enrichment/accepted-connections
 * Step 3: Manually trigger enrichment of accepted connections
 * Fetches attendee_id from Unipile for prospects with status ACCEPTED_REQUEST
 */
export async function enrichAcceptedConnections(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    console.log(`[Step 3 API] Manual enrichment triggered by user ${user.email}`);
    
    const result = await triggerEnrichment();
    
    if (result.success) {
      return res.status(200).json({
        success: true,
        message: result.message,
        data: result.results,
      });
    } else {
      return res.status(500).json({
        success: false,
        message: result.message,
      });
    }
  } catch (error: any) {
    console.error('[Step 3 API] Error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to enrich accepted connections',
    });
  }
}

/**
 * POST /api/v1/enrichment/enrich
 * Trigger enrichment for a prospect
 */
export async function enrichProspect(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { prospectId } = req.body;

    if (!prospectId) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'prospectId is required',
      });
    }

    // Add to enrichment queue
    const job = await enrichmentQueue.add('enrich-prospect', {
      prospectId,
      tenantId,
    });

    res.status(202).json({
      success: true,
      data: {
        jobId: job.id,
        prospectId,
        status: 'queued',
        message: 'Enrichment job queued',
      },
    });
  } catch (error: any) {
    console.error('Enrich prospect error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to enrich prospect',
    });
  }
}

/**
 * POST /api/v1/enrichment/batch
 * Batch enrich multiple prospects
 */
export async function batchEnrich(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { prospectIds } = req.body;

    if (!prospectIds || !Array.isArray(prospectIds)) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'prospectIds (array) is required',
      });
    }

    const jobs = [];

    for (const prospectId of prospectIds) {
      const job = await enrichmentQueue.add('enrich-prospect', {
        prospectId,
        tenantId,
      });
      jobs.push({ prospectId, jobId: job.id });
    }

    res.status(202).json({
      success: true,
      data: {
        total: jobs.length,
        jobs,
      },
    });
  } catch (error: any) {
    console.error('Batch enrich error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to batch enrich',
    });
  }
}

/**
 * POST /api/v1/enrichment/profile-analysis
 * Step 6: Manually trigger AI profile analysis
 * Analyzes profiles with Status = IN_PIPELINE that don't have analysis yet
 */
export async function triggerAIProfileAnalysis(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    console.log(`[Step 6 API] Manual AI profile analysis triggered by user ${user.email}`);
    
    const result = await triggerProfileAnalysis();
    
    if (result.success) {
      return res.status(200).json({
        success: true,
        message: result.message,
        data: result.results,
      });
    } else {
      return res.status(500).json({
        success: false,
        message: result.message,
      });
    }
  } catch (error: any) {
    console.error('[Step 6 API] Error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to run AI profile analysis',
    });
  }
}

/**
 * POST /api/v1/enrichment/profile-analysis/:prospectId
 * Step 6: Analyze a single prospect by ID
 */
export async function analyzeProspectProfile(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    const { prospectId } = req.params;
    
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    if (!prospectId) {
      return res.status(400).json({
        success: false,
        message: 'prospectId is required',
      });
    }

    console.log(`[Step 6 API] Analyzing prospect ${prospectId} for tenant ${user.tenantId}`);
    
    const result = await analyzeProspectById(prospectId, user.tenantId);
    
    if (result.success) {
      return res.status(200).json({
        success: true,
        message: result.message,
        data: result.analysis,
      });
    } else {
      return res.status(404).json({
        success: false,
        message: result.message,
      });
    }
  } catch (error: any) {
    console.error('[Step 6 API] Error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to analyze prospect profile',
    });
  }
}

/**
 * GET /api/v1/enrichment/pending-analysis
 * Step 6: Get list of prospects pending AI analysis
 */
export async function getPendingAnalysis(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    const limit = parseInt(req.query.limit as string) || 50;
    
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const result = await getProspectsPendingAnalysis(user.tenantId, limit);
    
    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('[Step 6 API] Error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to get pending analysis list',
    });
  }
}
