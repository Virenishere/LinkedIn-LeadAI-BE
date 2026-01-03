import { Request, Response } from 'express';
import { automationService } from './automation.service.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';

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

    // Validate requestsPerDay
    const requestsPerDayNum = parseInt(String(requestsPerDay));
    if (isNaN(requestsPerDayNum) || requestsPerDayNum < 1 || requestsPerDayNum > 20) {
      return res.status(400).json({
        success: false,
        message: 'requestsPerDay must be a number between 1 and 20',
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
