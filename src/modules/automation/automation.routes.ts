import { Router } from 'express';
import { authenticateToken } from '../../middlewares/auth.middleware.js';
import * as automationController from './automation.controller.js';

const router = Router();

// All routes require authentication
router.use(authenticateToken);

/**
 * POST /api/v1/automations
 * Create a new automation
 */
router.post('/', automationController.createAutomation);

/**
 * GET /api/v1/automations
 * Get all automations for the tenant
 */
router.get('/', automationController.getAutomations);

/**
 * GET /api/v1/automations/stats
 * Get automation statistics
 */
router.get('/stats', automationController.getAutomationStats);

/**
 * GET /api/v1/automations/:id
 * Get a single automation
 */
router.get('/:id', automationController.getAutomationById);

/**
 * PATCH /api/v1/automations/:id
 * Update an automation
 */
router.patch('/:id', automationController.updateAutomation);

/**
 * POST /api/v1/automations/:id/stop
 * Stop an automation
 */
router.post('/:id/stop', automationController.stopAutomation);

/**
 * POST /api/v1/automations/:id/trigger
 * Manually trigger automation processing (send invitations now)
 */
router.post('/:id/trigger', automationController.triggerAutomation);

/**
 * DELETE /api/v1/automations/:id
 * Delete an automation
 */
router.delete('/:id', automationController.deleteAutomation);

export default router;
