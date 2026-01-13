import { Request, Response } from 'express';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../db/prisma/client.js';
import { 
  triggerAcceptedConnectionMessageProcessing,
  getProspectsPendingWelcomeMessage,
  getWelcomeMessageStats,
} from '../../crons/process-accepted-connection-messages.js';

/**
 * POST /api/v1/automation/welcome-messages/enable
 * Enable welcome message automation for newly accepted connections
 */
export async function enableWelcomeMessages(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    const {
      linkedInAccountId,
      welcomeMessagePrompt,
      useBrowserForWelcome = true,
      welcomeMessageDelay = 60,
    } = req.body;

    // Get or create connection automation
    let automation = await prisma.connectionAutomation.findFirst({
      where: {
        tenantId,
        linkedInAccountId: linkedInAccountId || undefined,
        status: 'RUNNING',
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!automation) {
      // Create new automation
      const linkedInAccount = await prisma.linkedInAccount.findFirst({
        where: {
          tenantId,
          isActive: true,
          id: linkedInAccountId || undefined,
        },
        orderBy: { createdAt: 'desc' },
      });

      if (!linkedInAccount) {
        return res.status(404).json({
          success: false,
          error: 'No active LinkedIn account found',
        });
      }

      automation = await prisma.connectionAutomation.create({
        data: {
          tenantId,
          linkedInAccountId: linkedInAccount.id,
          status: 'RUNNING',
          startDate: new Date(),
          endDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000), // 1 year from now
          requestsPerDay: 15,
          sendWelcomeMessage: true,
          welcomeMessagePrompt,
          useBrowserForWelcome,
          welcomeMessageDelay,
        },
      });
    } else {
      // Update existing automation
      automation = await prisma.connectionAutomation.update({
        where: { id: automation.id },
        data: {
          sendWelcomeMessage: true,
          welcomeMessagePrompt: welcomeMessagePrompt || automation.welcomeMessagePrompt,
          useBrowserForWelcome: useBrowserForWelcome ?? automation.useBrowserForWelcome,
          welcomeMessageDelay: welcomeMessageDelay ?? automation.welcomeMessageDelay,
        },
      });
    }

    return res.json({
      success: true,
      data: automation,
      message: 'Welcome message automation enabled',
    });
  } catch (error: any) {
    console.error('❌ Enable welcome messages error:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to enable welcome messages',
    });
  }
}

/**
 * POST /api/v1/automation/welcome-messages/disable
 * Disable welcome message automation
 */
export async function disableWelcomeMessages(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    // Update all running automations for this tenant
    await prisma.connectionAutomation.updateMany({
      where: {
        tenantId,
        status: 'RUNNING',
      },
      data: {
        sendWelcomeMessage: false,
      },
    });

    return res.json({
      success: true,
      message: 'Welcome message automation disabled',
    });
  } catch (error: any) {
    console.error('❌ Disable welcome messages error:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to disable welcome messages',
    });
  }
}

/**
 * GET /api/v1/automation/welcome-messages/settings
 * Get welcome message automation settings
 */
export async function getWelcomeMessageSettings(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    const automation = await prisma.connectionAutomation.findFirst({
      where: {
        tenantId,
        status: 'RUNNING',
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!automation) {
      return res.json({
        success: true,
        data: {
          enabled: false,
          settings: null,
        },
      });
    }

    return res.json({
      success: true,
      data: {
        enabled: automation.sendWelcomeMessage,
        settings: {
          welcomeMessagePrompt: automation.welcomeMessagePrompt,
          useBrowserForWelcome: automation.useBrowserForWelcome,
          welcomeMessageDelay: automation.welcomeMessageDelay,
          welcomeMessagesSent: automation.welcomeMessagesSent,
        },
      },
    });
  } catch (error: any) {
    console.error('❌ Get welcome message settings error:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to get settings',
    });
  }
}

/**
 * PATCH /api/v1/automation/welcome-messages/settings
 * Update welcome message automation settings
 */
export async function updateWelcomeMessageSettings(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    const { welcomeMessagePrompt, useBrowserForWelcome, welcomeMessageDelay } = req.body;

    const automation = await prisma.connectionAutomation.findFirst({
      where: {
        tenantId,
        status: 'RUNNING',
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!automation) {
      return res.status(404).json({
        success: false,
        error: 'No active automation found. Please enable welcome messages first.',
      });
    }

    const updated = await prisma.connectionAutomation.update({
      where: { id: automation.id },
      data: {
        ...(welcomeMessagePrompt !== undefined && { welcomeMessagePrompt }),
        ...(useBrowserForWelcome !== undefined && { useBrowserForWelcome }),
        ...(welcomeMessageDelay !== undefined && { welcomeMessageDelay }),
      },
    });

    return res.json({
      success: true,
      data: updated,
      message: 'Settings updated successfully',
    });
  } catch (error: any) {
    console.error('❌ Update welcome message settings error:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to update settings',
    });
  }
}

/**
 * POST /api/v1/automation/welcome-messages/trigger
 * Manually trigger welcome message processing for accepted connections
 */
export async function triggerWelcomeMessageProcessing(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    console.log(`[Welcome Message API] Manual trigger requested by tenant ${tenantId}`);

    const result = await triggerAcceptedConnectionMessageProcessing();

    return res.json({
      success: result.success,
      message: result.message,
      data: result.results,
    });
  } catch (error: any) {
    console.error('❌ Trigger welcome message processing error:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to trigger processing',
    });
  }
}

/**
 * GET /api/v1/automation/welcome-messages/pending
 * Get prospects pending welcome messages
 */
export async function getPendingWelcomeMessages(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    const limit = parseInt(req.query.limit as string) || 50;
    const result = await getProspectsPendingWelcomeMessage(tenantId, limit);

    return res.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('❌ Get pending welcome messages error:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to get pending messages',
    });
  }
}

/**
 * GET /api/v1/automation/welcome-messages/stats/:automationId
 * Get welcome message stats for an automation
 */
export async function getWelcomeMessageStatsHandler(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const { automationId } = req.params;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    // Verify automation belongs to tenant
    const automation = await prisma.connectionAutomation.findFirst({
      where: {
        id: automationId,
        tenantId,
      },
    });

    if (!automation) {
      return res.status(404).json({
        success: false,
        error: 'Automation not found',
      });
    }

    const stats = await getWelcomeMessageStats(automationId);

    return res.json({
      success: true,
      data: {
        automationId,
        ...stats,
      },
    });
  } catch (error: any) {
    console.error('❌ Get welcome message stats error:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to get stats',
    });
  }
}
