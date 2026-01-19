import { Router } from 'express';
import { authMiddleware } from '../../middlewares/auth.middleware.js';
import * as analyticsController from './analytics.controller.js';

const router = Router();

// All routes require authentication
router.use(authMiddleware());

/**
 * GET /api/v1/analytics/dashboard
 * Get dashboard overview with KPIs
 */
router.get('/dashboard', analyticsController.getDashboard);

/**
 * GET /api/v1/analytics/pipeline
 * Get pipeline metrics with conversion funnel
 */
router.get('/pipeline', analyticsController.getPipelineMetrics);

/**
 * GET /api/v1/analytics/messages
 * Get message performance metrics
 */
router.get('/messages', analyticsController.getMessageMetrics);

/**
 * GET /api/v1/analytics/timeseries
 * Get time-series data for charts
 */
router.get('/timeseries', analyticsController.getTimeSeriesData);

/**
 * GET /api/v1/analytics/daily-pipeline
 * Get daily pipeline distribution for Daily Activity graph
 */
router.get('/daily-pipeline', analyticsController.getDailyPipelineDistribution);

/**
 * GET /api/v1/analytics/campaigns/:id/stats
 * Get campaign statistics
 */
router.get('/campaigns/:id/stats', analyticsController.getCampaignStats);

/**
 * GET /api/v1/analytics/export
 * Export prospects to CSV
 */
router.get('/export', analyticsController.exportProspects);

export default router;
