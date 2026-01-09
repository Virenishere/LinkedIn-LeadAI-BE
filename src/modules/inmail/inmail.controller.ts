import { Request, Response } from 'express';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { inmailService } from './inmail.service.js';
import {
  triggerInmailGeneration,
  getInmailGenerationStats,
} from '../../crons/process-inmail-generation.js';
import {
  triggerInmailSending,
  sendSingleInmail,
} from '../../crons/process-inmail-sending.js';
import {
  triggerInmailFollowUpCheck,
  processFollowUpInmail,
  getFollowUpStats,
} from '../../crons/process-inmail-followup.js';

/**
 * Step 9: InMail Controller
 * 
 * Handles all InMail-related API endpoints for Open Profile prospects
 */

/**
 * GET /api/v1/inmail/stats
 * Get InMail statistics for dashboard
 */
export async function getInmailStats(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    const [generationStats, followUpStats] = await Promise.all([
      getInmailGenerationStats(tenantId),
      getFollowUpStats(tenantId),
    ]);

    return res.json({
      success: true,
      data: {
        generation: generationStats,
        followUp: followUpStats,
      },
    });
  } catch (error: any) {
    console.error('[InMail Controller] Error getting stats:', error.message);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
}

/**
 * GET /api/v1/inmail/pending-generation
 * Get Open Profile prospects pending InMail generation
 */
export async function getPendingGeneration(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    const limit = parseInt(req.query.limit as string) || 50;
    const result = await inmailService.getProspectsPendingInmailGeneration(tenantId, limit);

    return res.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('[InMail Controller] Error getting pending generation:', error.message);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
}

/**
 * GET /api/v1/inmail/to-review
 * Get InMails ready for review
 */
export async function getInmailsToReview(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    const limit = parseInt(req.query.limit as string) || 50;
    const result = await inmailService.getInmailsToReview(tenantId, limit);

    return res.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('[InMail Controller] Error getting InMails to review:', error.message);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
}

/**
 * GET /api/v1/inmail/ready-to-send
 * Get InMails approved and ready to send
 */
export async function getReadyToSend(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    const limit = parseInt(req.query.limit as string) || 50;
    const result = await inmailService.getProspectsReadyToSendInmail(tenantId, limit);

    return res.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('[InMail Controller] Error getting ready to send:', error.message);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
}

/**
 * GET /api/v1/inmail/needing-followup
 * Get InMails that need follow-up (sent > 7 days ago, no reply)
 */
export async function getNeedingFollowUp(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    const limit = parseInt(req.query.limit as string) || 50;
    const result = await inmailService.getInmailsNeedingFollowUp(tenantId, limit);

    return res.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('[InMail Controller] Error getting needing follow-up:', error.message);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
}

/**
 * POST /api/v1/inmail/generate/:prospectId
 * Generate InMail content for a specific prospect
 */
export async function generateInmail(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const { prospectId } = req.params;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    if (!prospectId) {
      return res.status(400).json({
        success: false,
        error: 'prospectId is required',
      });
    }

    const result = await inmailService.generateInmailContent(prospectId, tenantId);

    if (result.success) {
      return res.json({
        success: true,
        data: {
          subject: result.subject,
          message: result.message,
        },
      });
    } else {
      return res.status(400).json({
        success: false,
        error: result.error,
      });
    }
  } catch (error: any) {
    console.error('[InMail Controller] Error generating InMail:', error.message);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
}

/**
 * POST /api/v1/inmail/generate-batch
 * Trigger batch InMail generation for all pending Open Profile prospects
 */
export async function generateBatch(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    const result = await triggerInmailGeneration();

    return res.json({
      success: result.success,
      message: result.message,
      data: result.results,
    });
  } catch (error: any) {
    console.error('[InMail Controller] Error in batch generation:', error.message);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
}

/**
 * POST /api/v1/inmail/approve/:prospectId
 * Approve an InMail and mark it ready to send
 */
export async function approveInmail(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const { prospectId } = req.params;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    if (!prospectId) {
      return res.status(400).json({
        success: false,
        error: 'prospectId is required',
      });
    }

    const result = await inmailService.approveInmail(prospectId, tenantId);

    if (result.success) {
      return res.json({
        success: true,
        message: 'InMail approved and ready to send',
      });
    } else {
      return res.status(400).json({
        success: false,
        error: result.error,
      });
    }
  } catch (error: any) {
    console.error('[InMail Controller] Error approving InMail:', error.message);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
}

/**
 * PUT /api/v1/inmail/update/:prospectId
 * Update InMail content (for manual edits)
 */
export async function updateInmail(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const { prospectId } = req.params;
    const { subject, message } = req.body;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    if (!prospectId) {
      return res.status(400).json({
        success: false,
        error: 'prospectId is required',
      });
    }

    if (!subject || !message) {
      return res.status(400).json({
        success: false,
        error: 'subject and message are required',
      });
    }

    const result = await inmailService.updateInmailContent(prospectId, tenantId, subject, message);

    if (result.success) {
      return res.json({
        success: true,
        message: 'InMail updated successfully',
      });
    } else {
      return res.status(400).json({
        success: false,
        error: result.error,
      });
    }
  } catch (error: any) {
    console.error('[InMail Controller] Error updating InMail:', error.message);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
}

/**
 * POST /api/v1/inmail/send/:prospectId
 * Send a single InMail
 */
export async function sendInmail(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const { prospectId } = req.params;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    if (!prospectId) {
      return res.status(400).json({
        success: false,
        error: 'prospectId is required',
      });
    }

    const result = await sendSingleInmail(prospectId, tenantId);

    if (result.success) {
      return res.json({
        success: true,
        message: result.message,
        data: {
          messageId: result.messageId,
        },
      });
    } else {
      return res.status(400).json({
        success: false,
        error: result.message,
      });
    }
  } catch (error: any) {
    console.error('[InMail Controller] Error sending InMail:', error.message);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
}

/**
 * POST /api/v1/inmail/send-batch
 * Trigger batch InMail sending for all ready-to-send InMails
 */
export async function sendBatch(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    const result = await triggerInmailSending();

    return res.json({
      success: result.success,
      message: result.message,
      data: result.results,
    });
  } catch (error: any) {
    console.error('[InMail Controller] Error in batch sending:', error.message);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
}

/**
 * POST /api/v1/inmail/followup-check
 * Trigger follow-up check for InMails sent > 7 days ago
 */
export async function checkFollowUps(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    const result = await triggerInmailFollowUpCheck();

    return res.json({
      success: result.success,
      message: result.message,
      data: result.results,
    });
  } catch (error: any) {
    console.error('[InMail Controller] Error in follow-up check:', error.message);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
}

/**
 * POST /api/v1/inmail/send-followup/:prospectId
 * Generate and send a follow-up InMail
 */
export async function sendFollowUpInmail(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const { prospectId } = req.params;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    if (!prospectId) {
      return res.status(400).json({
        success: false,
        error: 'prospectId is required',
      });
    }

    const result = await processFollowUpInmail(prospectId, tenantId);

    if (result.success) {
      return res.json({
        success: true,
        message: result.message,
      });
    } else {
      return res.status(400).json({
        success: false,
        error: result.message,
      });
    }
  } catch (error: any) {
    console.error('[InMail Controller] Error sending follow-up:', error.message);
    return res.status(500).json({
      success: false,
      error: error.message,
    });
  }
}

