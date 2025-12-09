import { Request, Response } from 'express';
import { enrichmentQueue } from '../../queues/enrichment.queue.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';

/**
 * Enrichment Controller
 * Handles prospect enrichment requests
 */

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
