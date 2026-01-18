/**
 * InMail Workflow Controller
 * 
 * API endpoints for managing LinkedIn InMail automation workflow
 */

import { Request, Response } from 'express';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { inmailWorkflowService } from '../../services/inmail-workflow.service.js';
import { prisma } from '../../db/prisma/client.js';
import { 
  triggerInmailAutomation 
} from '../../crons/inmail-automation-master.cron.js';
import { 
  triggerInmailLimitReset 
} from '../../crons/reset-inmail-limits.js';

/**
 * Detect profile type (Open vs Closed)
 * POST /api/v1/inmail/detect-profile/:prospectId
 */
export async function detectProfileType(req: AuthRequest, res: Response) {
  try {
    const { prospectId } = req.params;
    const tenantId = req.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const result = await inmailWorkflowService.detectProfileType(prospectId, tenantId);

    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('[InMail Controller] Profile detection error:', error.message);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

/**
 * Generate InMail content
 * POST /api/v1/inmail/generate/:prospectId
 */
export async function generateInMail(req: AuthRequest, res: Response) {
  try {
    const { prospectId } = req.params;
    const tenantId = req.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const result = await inmailWorkflowService.generateInMailContent(prospectId, tenantId);

    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.error,
      });
    }

    return res.status(200).json({
      success: true,
      data: {
        subject: result.subject,
        message: result.message,
      },
    });
  } catch (error: any) {
    console.error('[InMail Controller] Generation error:', error.message);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

/**
 * Send InMail
 * POST /api/v1/inmail/send/:prospectId
 */
export async function sendInMail(req: AuthRequest, res: Response) {
  try {
    const { prospectId } = req.params;
    const tenantId = req.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const result = await inmailWorkflowService.sendInMail(prospectId, tenantId);

    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.error,
      });
    }

    return res.status(200).json({
      success: true,
      data: {
        messageId: result.messageId,
      },
      message: 'InMail sent successfully',
    });
  } catch (error: any) {
    console.error('[InMail Controller] Send error:', error.message);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

/**
 * Send connection request
 * POST /api/v1/inmail/connection/:prospectId
 */
export async function sendConnectionRequest(req: AuthRequest, res: Response) {
  try {
    const { prospectId } = req.params;
    const { message } = req.body;
    const tenantId = req.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const result = await inmailWorkflowService.sendConnectionRequest(
      prospectId, 
      tenantId,
      message
    );

    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.error,
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Connection request sent successfully',
    });
  } catch (error: any) {
    console.error('[InMail Controller] Connection request error:', error.message);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

/**
 * Get workflow statistics
 * GET /api/v1/inmail/stats
 */
export async function getWorkflowStats(req: AuthRequest, res: Response) {
  try {
    const tenantId = req.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const stats = await inmailWorkflowService.getWorkflowStats(tenantId);

    return res.status(200).json({
      success: true,
      data: stats,
    });
  } catch (error: any) {
    console.error('[InMail Controller] Stats error:', error.message);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

/**
 * Check daily InMail limit
 * GET /api/v1/inmail/limit/:linkedInAccountId
 */
export async function checkDailyLimit(req: AuthRequest, res: Response) {
  try {
    const { linkedInAccountId } = req.params;
    const tenantId = req.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    // Verify account belongs to tenant
    const account = await prisma.linkedInAccount.findFirst({
      where: {
        id: linkedInAccountId,
        tenantId,
      },
    });

    if (!account) {
      return res.status(404).json({
        success: false,
        message: 'LinkedIn account not found',
      });
    }

    const limitCheck = await inmailWorkflowService.checkDailyLimit(linkedInAccountId);

    return res.status(200).json({
      success: true,
      data: limitCheck,
    });
  } catch (error: any) {
    console.error('[InMail Controller] Limit check error:', error.message);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

/**
 * Trigger InMail automation manually
 * POST /api/v1/inmail/trigger
 */
export async function triggerAutomation(req: AuthRequest, res: Response) {
  try {
    const tenantId = req.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const result = await triggerInmailAutomation();

    return res.status(200).json(result);
  } catch (error: any) {
    console.error('[InMail Controller] Trigger error:', error.message);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

/**
 * Reset InMail limits manually
 * POST /api/v1/inmail/reset-limits
 */
export async function resetLimits(req: AuthRequest, res: Response) {
  try {
    const tenantId = req.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const result = await triggerInmailLimitReset();

    return res.status(200).json(result);
  } catch (error: any) {
    console.error('[InMail Controller] Reset limits error:', error.message);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

/**
 * Get prospects needing follow-up InMail
 * GET /api/v1/inmail/follow-ups
 */
export async function getFollowUpProspects(req: AuthRequest, res: Response) {
  try {
    const tenantId = req.user?.tenantId;
    const limit = parseInt(req.query.limit as string) || 50;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const prospects = await inmailWorkflowService.findProspectsNeedingFollowUpInMail(
      tenantId,
      limit
    );

    return res.status(200).json({
      success: true,
      data: {
        total: prospects.length,
        prospects,
      },
    });
  } catch (error: any) {
    console.error('[InMail Controller] Follow-ups error:', error.message);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

/**
 * Get rejected prospects needing InMail
 * GET /api/v1/inmail/rejected
 */
export async function getRejectedProspects(req: AuthRequest, res: Response) {
  try {
    const tenantId = req.user?.tenantId;
    const limit = parseInt(req.query.limit as string) || 50;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const prospects = await inmailWorkflowService.findRejectedProspectsNeedingInMail(
      tenantId,
      limit
    );

    return res.status(200).json({
      success: true,
      data: {
        total: prospects.length,
        prospects,
      },
    });
  } catch (error: any) {
    console.error('[InMail Controller] Rejected prospects error:', error.message);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

/**
 * Get InMails needing follow-up
 * GET /api/v1/inmail/inmail-follow-ups
 */
export async function getInMailFollowUps(req: AuthRequest, res: Response) {
  try {
    const tenantId = req.user?.tenantId;
    const limit = parseInt(req.query.limit as string) || 50;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const prospects = await inmailWorkflowService.findInMailsNeedingFollowUp(
      tenantId,
      limit
    );

    return res.status(200).json({
      success: true,
      data: {
        total: prospects.length,
        prospects,
      },
    });
  } catch (error: any) {
    console.error('[InMail Controller] InMail follow-ups error:', error.message);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

/**
 * Generate follow-up InMail
 * POST /api/v1/inmail/generate-follow-up/:prospectId
 */
export async function generateFollowUpInMail(req: AuthRequest, res: Response) {
  try {
    const { prospectId } = req.params;
    const tenantId = req.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const result = await inmailWorkflowService.generateFollowUpInMail(prospectId, tenantId);

    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.error,
      });
    }

    return res.status(200).json({
      success: true,
      data: {
        subject: result.subject,
        message: result.message,
      },
    });
  } catch (error: any) {
    console.error('[InMail Controller] Follow-up generation error:', error.message);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}
