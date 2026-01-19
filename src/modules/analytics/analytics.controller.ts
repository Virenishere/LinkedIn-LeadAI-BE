import { Request, Response } from 'express';
import { analyticsService } from './analytics.service.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';

/**
 * Analytics Controller
 * Handles analytics and reporting requests
 */

/**
 * GET /api/v1/analytics/dashboard
 * Get dashboard KPIs
 */
export async function getDashboard(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { campaignId } = req.query;

    const dashboard = await analyticsService.getDashboard(tenantId, campaignId as string);

    res.json({
      success: true,
      data: dashboard,
    });
  } catch (error: any) {
    console.error('Get dashboard error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to get dashboard data',
    });
  }
}

/**
 * GET /api/v1/analytics/pipeline
 * Get pipeline metrics
 */
export async function getPipelineMetrics(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { campaignId } = req.query;

    const metrics = await analyticsService.getPipelineMetrics(tenantId, campaignId as string);

    res.json({
      success: true,
      data: metrics,
    });
  } catch (error: any) {
    console.error('Get pipeline metrics error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to get pipeline metrics',
    });
  }
}

/**
 * GET /api/v1/analytics/messages
 * Get message performance metrics
 */
export async function getMessageMetrics(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { campaignId } = req.query;

    const metrics = await analyticsService.getMessageMetrics(tenantId, campaignId as string);

    res.json({
      success: true,
      data: metrics,
    });
  } catch (error: any) {
    console.error('Get message metrics error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to get message metrics',
    });
  }
}

/**
 * GET /api/v1/analytics/campaigns/:id/stats
 * Get campaign statistics
 */
export async function getCampaignStats(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { id } = req.params;

    if (!id) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Campaign ID is required',
      });
    }

    const stats = await analyticsService.getCampaignStats(id, tenantId);

    res.json({
      success: true,
      data: stats,
    });
  } catch (error: any) {
    console.error('Get campaign stats error:', error);
    res.status(404).json({
      error: 'Not Found',
      message: error.message || 'Campaign not found',
    });
  }
}

/**
 * GET /api/v1/analytics/timeseries
 * Get time-series data for charts
 */
export async function getTimeSeriesData(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { days } = req.query;

    const data = await analyticsService.getTimeSeriesData(
      tenantId,
      days ? parseInt(days as string) : 30
    );

    res.json({
      success: true,
      data,
    });
  } catch (error: any) {
    console.error('Get time series data error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to get time series data',
    });
  }
}

/**
 * GET /api/v1/analytics/daily-pipeline
 * Get daily pipeline distribution for Daily Activity graph
 */
export async function getDailyPipelineDistribution(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { days } = req.query;

    const data = await analyticsService.getDailyPipelineDistribution(
      tenantId,
      days ? parseInt(days as string) : 30
    );

    res.json({
      success: true,
      data,
    });
  } catch (error: any) {
    console.error('Get daily pipeline distribution error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to get daily pipeline distribution',
    });
  }
}

/**
 * GET /api/v1/analytics/export
 * Export prospects to CSV
 */
export async function exportProspects(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { campaignId } = req.query;

    const { csv, filename } = await analyticsService.exportProspects(
      tenantId,
      campaignId as string
    );

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  } catch (error: any) {
    console.error('Export prospects error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to export prospects',
    });
  }
}
