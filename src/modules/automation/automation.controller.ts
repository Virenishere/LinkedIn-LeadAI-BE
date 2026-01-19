import { Request, Response } from 'express';
import { automationService } from './automation.service.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { prisma, withRetry } from '../../db/prisma/client.js';
import { searchAndSaveNewProspect } from '../../crons/process-connection-automations.js';

/**
 * Automation Controller
 */

/**
 * POST /api/v1/automations
 * Create a new automation
 */
export async function createAutomation(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    if (!user || !user.tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    console.log('Create automation request body:', JSON.stringify(req.body, null, 2));
    console.log('User tenantId:', user.tenantId);

    const {
      linkedInAccountId,
      startDate,
      endDate,
      requestsPerDay,
      locations,
      industries,
      keywords,
      jobTitles,
    } = req.body;

    // Validate required fields
    if (!linkedInAccountId || !startDate || !endDate || requestsPerDay === undefined) {
      console.log('Validation failed - missing fields:', {
        linkedInAccountId: !!linkedInAccountId,
        startDate: !!startDate,
        endDate: !!endDate,
        requestsPerDay: requestsPerDay !== undefined,
      });
      return res.status(400).json({
        success: false,
        message: 'Missing required fields: linkedInAccountId, startDate, endDate, requestsPerDay',
        received: {
          linkedInAccountId: !!linkedInAccountId,
          startDate: !!startDate,
          endDate: !!endDate,
          requestsPerDay: requestsPerDay !== undefined,
        },
      });
    }

    // Validate date format
    const startDateObj = new Date(startDate);
    const endDateObj = new Date(endDate);
    
    if (isNaN(startDateObj.getTime())) {
      return res.status(400).json({
        success: false,
        message: 'Invalid startDate format',
      });
    }

    if (isNaN(endDateObj.getTime())) {
      return res.status(400).json({
        success: false,
        message: 'Invalid endDate format',
      });
    }

    // Validate requestsPerDay (max 30 for safe daily limit)
    const requestsPerDayNum = parseInt(String(requestsPerDay));
    if (isNaN(requestsPerDayNum) || requestsPerDayNum < 1 || requestsPerDayNum > 30) {
      return res.status(400).json({
        success: false,
        message: 'requestsPerDay must be a number between 1 and 30',
      });
    }

    console.log('Calling automationService.createAutomation with:', {
      tenantId: user.tenantId,
      linkedInAccountId,
      startDate: startDateObj.toISOString(),
      endDate: endDateObj.toISOString(),
      requestsPerDay: requestsPerDayNum,
    });

    const automation = await automationService.createAutomation({
      tenantId: user.tenantId,
      linkedInAccountId,
      startDate: startDateObj,
      endDate: endDateObj,
      requestsPerDay: requestsPerDayNum,
      locations: locations || undefined,
      industries: industries || undefined,
      keywords: keywords || undefined,
      jobTitles: jobTitles || undefined,
    });

    console.log('Automation created successfully:', automation.id);

    res.status(201).json({
      success: true,
      data: automation,
    });
  } catch (error: any) {
    console.error('Error creating automation:', error);
    console.error('Error stack:', error.stack);
    res.status(400).json({
      success: false,
      message: error.message || 'Failed to create automation',
      error: process.env.NODE_ENV === 'development' ? error.stack : undefined,
    });
  }
}

/**
 * GET /api/v1/automations
 * Get all automations for the tenant
 */
export async function getAutomations(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    if (!user || !user.tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const { status } = req.query;

    const automations = await automationService.getAutomations(
      user.tenantId,
      status as any
    );

    res.status(200).json({
      success: true,
      data: automations,
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to fetch automations',
    });
  }
}

/**
 * GET /api/v1/automations/:id
 * Get a single automation
 */
export async function getAutomationById(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    if (!user || !user.tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const { id } = req.params;

    const automation = await automationService.getAutomationById(
      id,
      user.tenantId
    );

    res.status(200).json({
      success: true,
      data: automation,
    });
  } catch (error: any) {
    res.status(404).json({
      success: false,
      message: error.message || 'Automation not found',
    });
  }
}

/**
 * PATCH /api/v1/automations/:id
 * Update an automation
 */
export async function updateAutomation(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    if (!user || !user.tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const { id } = req.params;
    const updateData = req.body;

    // Convert date strings to Date objects if provided
    if (updateData.startDate) {
      updateData.startDate = new Date(updateData.startDate);
    }
    if (updateData.endDate) {
      updateData.endDate = new Date(updateData.endDate);
    }
    if (updateData.requestsPerDay) {
      updateData.requestsPerDay = parseInt(updateData.requestsPerDay);
    }

    const automation = await automationService.updateAutomation(
      id,
      user.tenantId,
      updateData
    );

    res.status(200).json({
      success: true,
      data: automation,
    });
  } catch (error: any) {
    res.status(400).json({
      success: false,
      message: error.message || 'Failed to update automation',
    });
  }
}

/**
 * POST /api/v1/automations/:id/stop
 * Stop an automation
 */
export async function stopAutomation(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    if (!user || !user.tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const { id } = req.params;

    const automation = await automationService.stopAutomation(id, user.tenantId);

    res.status(200).json({
      success: true,
      data: automation,
      message: 'Automation stopped successfully',
    });
  } catch (error: any) {
    res.status(400).json({
      success: false,
      message: error.message || 'Failed to stop automation',
    });
  }
}

/**
 * DELETE /api/v1/automations/:id
 * Delete an automation
 */
export async function deleteAutomation(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    if (!user || !user.tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const { id } = req.params;

    await automationService.deleteAutomation(id, user.tenantId);

    res.status(200).json({
      success: true,
      message: 'Automation deleted successfully',
    });
  } catch (error: any) {
    res.status(400).json({
      success: false,
      message: error.message || 'Failed to delete automation',
    });
  }
}

/**
 * GET /api/v1/automations/stats
 * Get automation statistics
 */
export async function getAutomationStats(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    if (!user || !user.tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const stats = await automationService.getAutomationStats(user.tenantId);

    res.status(200).json({
      success: true,
      data: stats,
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to fetch automation stats',
    });
  }
}

/**
 * POST /api/v1/automations/:id/trigger
 * Manually trigger automation processing
 */
export async function triggerAutomation(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    if (!user || !user.tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const { id } = req.params;

    console.log(`[triggerAutomation] Manually triggering automation ${id} for tenant ${user.tenantId}`);

    const automation = await automationService.triggerAutomation(id, user.tenantId);

    res.status(200).json({
      success: true,
      data: automation,
      message: 'Automation processing triggered successfully',
    });
  } catch (error: any) {
    console.error('[triggerAutomation] Error:', error);
    res.status(400).json({
      success: false,
      message: error.message || 'Failed to trigger automation',
    });
  }
}

/**
 * GET /api/v1/automations/:id/prospects
 * Get prospects for a specific ConnectionAutomation
 * Query params:
 *   - filter: 'all' | 'sent' | 'accepted' | 'pending' (default: 'all')
 *   - limit: number (default: 50)
 *   - offset: number (default: 0)
 */
export async function getAutomationProspects(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    if (!user || !user.tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const { id } = req.params;
    const { filter = 'all', limit = '50', offset = '0' } = req.query;

    // Get the automation to verify it belongs to this tenant
    const automation = await withRetry(() =>
      prisma.connectionAutomation.findFirst({
        where: {
          id,
          tenantId: user.tenantId,
        },
      })
    );

    if (!automation) {
      return res.status(404).json({
        success: false,
        message: 'Automation not found',
      });
    }

    // Base query: prospects that were sent connections by THIS specific automation
    const baseWhere: any = {
      tenantId: user.tenantId,
      connectionAutomationId: automation.id, // Only prospects from this specific automation
    };

    // Build where clause based on filter
    let whereClause: any = { ...baseWhere };
    
    switch (filter) {
      case 'sent':
        // All prospects where connection was sent by this automation (baseWhere already filters this)
        break;
      case 'accepted':
        // Only prospects who accepted (are connected or have messages)
        whereClause = {
          ...baseWhere,
          OR: [
            { status: 'CONNECTED' },
            { status: 'ACCEPTED_REQUEST' },
            { status: 'MESSAGE_1_SENT' },
            { status: 'MESSAGE_2_SENT' },
            { status: 'MESSAGE_3_SENT' },
            { status: 'REPLIED' },
            { status: 'HOT_LEAD' },
            { status: 'ENRICHED' },
            { status: 'READY_TO_SEND' },
            { connectionAcceptedAt: { not: null } },
          ],
        };
        break;
      case 'pending':
        // Only prospects with pending connection requests
        whereClause = {
          ...baseWhere,
          status: 'CONNECTION_PENDING',
        };
        break;
      case 'all':
      default:
        // All prospects from this automation
        break;
    }

    // Get prospects with retry for transient connection errors
    const [prospects, total] = await withRetry(() =>
      Promise.all([
        prisma.prospect.findMany({
          where: whereClause,
          select: {
            id: true,
            fullName: true,
            firstName: true,
            lastName: true,
            headline: true,
            company: true,
            position: true,
            location: true,
            linkedInUrl: true,
            avatarUrl: true,
            status: true,
            isOpenProfile: true,
            connectionSentAt: true,
            connectionAcceptedAt: true,
            sentFirstMessage: true,
            hasReplied: true,
            createdAt: true,
          },
          orderBy: [
            { connectionAcceptedAt: 'desc' },
            { connectionSentAt: 'desc' },
            { createdAt: 'desc' },
          ],
          take: Number(limit),
          skip: Number(offset),
        }),
        prisma.prospect.count({ where: whereClause }),
      ])
    );

    // Get stats for all prospects with connection activity for this account
    const [sentCount, acceptedCount, pendingCount] = await withRetry(() =>
      Promise.all([
        prisma.prospect.count({
          where: baseWhere,
        }),
        prisma.prospect.count({
          where: {
            ...baseWhere,
            OR: [
              { status: 'CONNECTED' },
              { status: 'ACCEPTED_REQUEST' },
              { status: 'MESSAGE_1_SENT' },
              { status: 'MESSAGE_2_SENT' },
              { status: 'MESSAGE_3_SENT' },
              { status: 'REPLIED' },
              { status: 'HOT_LEAD' },
              { status: 'ENRICHED' },
              { status: 'READY_TO_SEND' },
              { connectionAcceptedAt: { not: null } },
            ],
          },
        }),
        prisma.prospect.count({
          where: {
            ...baseWhere,
            status: 'CONNECTION_PENDING',
          },
        }),
      ])
    );

    res.status(200).json({
      success: true,
      data: {
        automation: {
          id: automation.id,
          keywords: automation.keywords,
          startDate: automation.startDate,
          endDate: automation.endDate,
          status: automation.status,
        },
        prospects,
        stats: {
          total,
          sent: sentCount,
          accepted: acceptedCount,
          pending: pendingCount,
        },
        pagination: {
          total,
          limit: Number(limit),
          offset: Number(offset),
          hasMore: Number(offset) + prospects.length < total,
        },
      },
    });
  } catch (error: any) {
    console.error('[getAutomationProspects] Error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to fetch automation prospects',
    });
  }
}

/**
 * POST /api/v1/automations/:id/build-queue
 * Check if scraped prospects count is below threshold (10) and trigger scraping if needed
 * This can be called from frontend to ensure queue is always filled
 */
export async function buildQueueIfNeeded(req: Request, res: Response) {
  try {
    const user = (req as AuthRequest).user;
    if (!user || !user.tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
      });
    }

    const { id } = req.params;
    const MIN_QUEUE_SIZE = 10;

    // Get the automation
    const automation = await prisma.connectionAutomation.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        status: 'RUNNING',
      },
      include: {
        linkedInAccount: true,
      },
    });

    if (!automation) {
      return res.status(404).json({
        success: false,
        message: 'Automation not found or not running',
      });
    }

    // Count current SCRAPED prospects for this automation
    const scrapedCount = await prisma.prospect.count({
      where: {
        tenantId: user.tenantId,
        linkedInAccountId: automation.linkedInAccountId,
        status: 'SCRAPED',
        connectionAutomationId: automation.id,
        connectionSentAt: null,
      },
    });

    let searched = false;
    let prospectsFound = 0;

    // If queue is below threshold, trigger search
    if (scrapedCount < MIN_QUEUE_SIZE) {
      console.log(`[Build Queue API] Queue has ${scrapedCount} prospects. Triggering search to build buffer...`);
      
      try {
        const result = await searchAndSaveNewProspect(automation);
        searched = true;
        prospectsFound = result ? 1 : 0;
        
        // Get updated count after search
        const updatedCount = await prisma.prospect.count({
          where: {
            tenantId: user.tenantId,
            linkedInAccountId: automation.linkedInAccountId,
            status: 'SCRAPED',
            connectionAutomationId: automation.id,
            connectionSentAt: null,
          },
        });

        return res.json({
          success: true,
          message: `Queue building triggered. Found ${prospectsFound} new prospect(s).`,
          data: {
            previousCount: scrapedCount,
            currentCount: updatedCount,
            searched,
            prospectsFound,
            threshold: MIN_QUEUE_SIZE,
          },
        });
      } catch (searchError: any) {
        console.error('[Build Queue API] Error during search:', searchError);
        return res.status(500).json({
          success: false,
          message: `Queue building triggered but search failed: ${searchError.message}`,
          data: {
            previousCount: scrapedCount,
            currentCount: scrapedCount,
            searched: true,
            prospectsFound: 0,
            error: searchError.message,
          },
        });
      }
    }

    // Queue is already sufficient
    return res.json({
      success: true,
      message: `Queue has sufficient prospects (${scrapedCount}/${MIN_QUEUE_SIZE})`,
      data: {
        previousCount: scrapedCount,
        currentCount: scrapedCount,
        searched: false,
        prospectsFound: 0,
        threshold: MIN_QUEUE_SIZE,
      },
    });
  } catch (error: any) {
    console.error('[Build Queue API] Error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to build queue',
    });
  }
}
