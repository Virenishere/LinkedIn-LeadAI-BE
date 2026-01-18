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
import { prisma } from '../../db/prisma/client.js';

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
    console.log('[InMail Controller] ===========================================');
    console.log('[InMail Controller] POST /send/:prospectId - Request received');
    console.log('[InMail Controller] Request params:', req.params);
    console.log('[InMail Controller] Request body:', req.body);
    console.log('[InMail Controller] Request method:', req.method);
    console.log('[InMail Controller] Request URL:', req.url);
    
    const tenantId = (req as AuthRequest).user?.tenantId;
    const { prospectId } = req.params;

    console.log('[InMail Controller] Prospect ID:', prospectId);
    console.log('[InMail Controller] Tenant ID:', tenantId);

    if (!tenantId) {
      console.error('[InMail Controller] ❌ Tenant not found in token');
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    if (!prospectId) {
      console.error('[InMail Controller] ❌ prospectId is required');
      return res.status(400).json({
        success: false,
        error: 'prospectId is required',
      });
    }

    console.log('[InMail Controller] Calling sendSingleInmail...');
    const result = await sendSingleInmail(prospectId, tenantId);
    console.log('[InMail Controller] sendSingleInmail result:', result);

    if (result.success) {
      console.log('[InMail Controller] ✅ InMail sent successfully');
      return res.json({
        success: true,
        message: result.message,
        data: {
          messageId: result.messageId,
          prospect: {
            id: prospectId,
          },
        },
      });
    } else {
      console.error('[InMail Controller] ❌ InMail send failed:', result.message);
      return res.status(400).json({
        success: false,
        error: result.message,
      });
    }
  } catch (error: any) {
    console.error('[InMail Controller] ❌ Error sending InMail:', error.message);
    console.error('[InMail Controller] Error stack:', error.stack);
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
 * GET /api/v1/inmail/prospect/:prospectId
 * Get InMail data (profile analysis + InMail subject/message) for a single prospect
 * Similar to soul scan endpoint
 */
export async function getInmailProspect(req: Request, res: Response) {
  try {
    console.log('[InMail Controller] ===========================================');
    console.log('[InMail Controller] GET /prospect/:prospectId - Request received');
    console.log('[InMail Controller] Request params:', req.params);
    console.log('[InMail Controller] Request query:', req.query);
    console.log('[InMail Controller] Request headers:', req.headers.authorization ? 'Authorization present' : 'No authorization');
    
    const tenantId = (req as AuthRequest).user?.tenantId;
    const { prospectId } = req.params;

    console.log('[InMail Controller] Prospect ID:', prospectId);
    console.log('[InMail Controller] Tenant ID:', tenantId);

    if (!tenantId) {
      console.error('[InMail Controller] No tenant ID found in token');
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    if (!prospectId) {
      console.error('[InMail Controller] No prospect ID provided');
      return res.status(400).json({
        success: false,
        error: 'prospectId is required',
      });
    }

    console.log('[InMail Controller] Querying database for prospect...');
    // Get prospect with InMail data
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId,
      },
      select: {
        id: true,
        fullName: true,
        headline: true,
        company: true,
        position: true,
        location: true,
        avatarUrl: true,
        linkedInUrl: true,
        profileSummary: true,
        inmailSubject: true,
        inmailMessage: true,
        inmailGeneratedAt: true,
        inmailSent: true,
        inmailSentAt: true,
        status: true,
        isOpenProfile: true,
      },
    });

    if (!prospect) {
      console.error('[InMail Controller] Prospect not found:', prospectId);
      return res.status(404).json({
        success: false,
        error: 'Prospect not found',
      });
    }

    console.log('[InMail Controller] Prospect found:', prospect.fullName);
    console.log('[InMail Controller] Has profile summary:', !!prospect.profileSummary);
    console.log('[InMail Controller] Has InMail subject:', !!prospect.inmailSubject);
    console.log('[InMail Controller] Has InMail message:', !!prospect.inmailMessage);

    const responseData = {
      success: true,
      data: {
        prospect: {
          id: prospect.id,
          fullName: prospect.fullName,
          headline: prospect.headline,
          company: prospect.company,
          position: prospect.position,
          location: prospect.location,
          avatarUrl: prospect.avatarUrl,
          linkedInUrl: prospect.linkedInUrl,
          status: prospect.status,
          isOpenProfile: prospect.isOpenProfile,
          profileAnalyzed: !!prospect.profileSummary, // Infer from profileSummary existence
        },
        analysis: prospect.profileSummary,
        subject: prospect.inmailSubject,
        message: prospect.inmailMessage,
        inmailGeneratedAt: prospect.inmailGeneratedAt,
        inmailSent: prospect.inmailSent,
        inmailSentAt: prospect.inmailSentAt,
      },
    };

    console.log('[InMail Controller] ✅ Sending response');
    return res.json(responseData);
  } catch (error: any) {
    console.error('[InMail Controller] ❌ Error getting prospect InMail data:', error);
    console.error('[InMail Controller] Error stack:', error.stack);
    return res.status(500).json({
      success: false,
      error: error.message || 'Internal server error',
    });
  }
}

/**
 * POST /api/v1/inmail/regenerate/:prospectId
 * Regenerate InMail content (subject + message) for a prospect
 */
export async function regenerateInmail(req: Request, res: Response) {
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
    console.error('[InMail Controller] Error regenerating InMail:', error.message);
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

