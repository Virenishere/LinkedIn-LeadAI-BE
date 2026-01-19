import { Router } from 'express';
import { authenticateToken } from '../../middlewares/auth.middleware.js';
import * as automationController from './automation.controller.js';
import * as welcomeMessageController from './welcome-message-automation.controller.js';
import * as messageAutomationController from './message-automation.controller.js';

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
 * GET /api/v1/automations/:id/prospects
 * Get prospects for a specific connection automation
 */
router.get('/:id/prospects', automationController.getAutomationProspects);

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
 * POST /api/v1/automations/:id/build-queue
 * Check if scraped prospects count is below 10 and trigger scraping if needed
 * This ensures the queue is always filled, even during cooldown periods
 */
router.post('/:id/build-queue', automationController.buildQueueIfNeeded);

/**
 * DELETE /api/v1/automations/:id
 * Delete an automation
 */
router.delete('/:id', automationController.deleteAutomation);

// ============================================================================
// Welcome Message Automation Routes
// ============================================================================

/**
 * POST /api/v1/automations/welcome-messages/enable
 * Enable automatic welcome messages for newly accepted connections
 */
router.post('/welcome-messages/enable', welcomeMessageController.enableWelcomeMessages);

/**
 * POST /api/v1/automations/welcome-messages/disable
 * Disable automatic welcome messages
 */
router.post('/welcome-messages/disable', welcomeMessageController.disableWelcomeMessages);

/**
 * GET /api/v1/automations/welcome-messages/settings
 * Get welcome message automation settings
 */
router.get('/welcome-messages/settings', welcomeMessageController.getWelcomeMessageSettings);

/**
 * PATCH /api/v1/automations/welcome-messages/settings
 * Update welcome message automation settings
 */
router.patch('/welcome-messages/settings', welcomeMessageController.updateWelcomeMessageSettings);

/**
 * POST /api/v1/automations/welcome-messages/trigger
 * Manually trigger welcome message processing for accepted connections
 */
router.post('/welcome-messages/trigger', welcomeMessageController.triggerWelcomeMessageProcessing);

/**
 * GET /api/v1/automations/welcome-messages/pending
 * Get prospects pending welcome messages
 */
router.get('/welcome-messages/pending', welcomeMessageController.getPendingWelcomeMessages);

/**
 * GET /api/v1/automations/welcome-messages/stats/:automationId
 * Get welcome message stats for an automation
 */
router.get('/welcome-messages/stats/:automationId', welcomeMessageController.getWelcomeMessageStatsHandler);

// ============================================================================
// Message Automation Routes
// ============================================================================

/**
 * POST /api/v1/automations/messages/trigger
 * Manually trigger message automation for all pending connections
 */
router.post('/messages/trigger', messageAutomationController.triggerMessageAutomation);

/**
 * POST /api/v1/automations/messages/trigger/:prospectId
 * Manually trigger message automation for a specific prospect
 */
router.post('/messages/trigger/:prospectId', messageAutomationController.triggerProspectMessageAutomation);

/**
 * GET /api/v1/automations/messages/pending
 * Get all prospects pending message automation
 */
router.get('/messages/pending', messageAutomationController.getPendingMessageAutomations);

export default router;
