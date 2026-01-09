import { Router } from 'express';
import { authenticateToken } from '../../middlewares/auth.middleware.js';
import * as flowManagerController from './flow-manager.controller.js';

const router = Router();

// All routes require authentication
router.use(authenticateToken);

/**
 * Step 10: Flow Manager Routes
 * 
 * These endpoints allow management and monitoring of daily flow assignments
 */

/**
 * POST /api/v1/flow-manager/trigger
 * Manually trigger daily flow assignment
 * 
 * What it does:
 * - Runs the Step 10 flow assignment immediately
 * - Moves IN_PIPELINE prospects to REQUEST_IN_QUEUE
 * - Sets daily limits for each LinkedIn account
 * 
 * Returns: { success, message, data: { accountsProcessed, totalAssigned } }
 */
router.post('/trigger', flowManagerController.triggerDailyFlowAssignment);

/**
 * GET /api/v1/flow-manager/status
 * Get today's flow assignment status
 * 
 * What it does:
 * - Shows how many prospects are queued for each action type
 * - Shows how many have been sent today vs limits
 * 
 * Returns: { success, data: { date, accounts, totals } }
 */
router.get('/status', flowManagerController.getTodayStatus);

/**
 * GET /api/v1/flow-manager/history
 * Get flow assignment history
 * 
 * Query params:
 * - days: Number of days of history (default: 7)
 * 
 * Returns: { success, data: { days, history } }
 */
router.get('/history', flowManagerController.getHistory);

/**
 * GET /api/v1/flow-manager/queue-counts
 * Get counts of prospects in each queue/status
 * 
 * What it does:
 * - Provides a complete breakdown of prospect statuses
 * - Useful for monitoring funnel progression
 * 
 * Returns: { success, data: { connectionFlow, inmailFlow, totals } }
 */
router.get('/queue-counts', flowManagerController.getQueueCounts);

/**
 * POST /api/v1/flow-manager/move-to-queue
 * Manually move prospects to connection queue
 * 
 * Body:
 * - prospectIds: string[] - IDs of prospects to move
 * - linkedInAccountId?: string - Optional account filter
 * 
 * Returns: { success, message, data: { movedCount, requestedCount } }
 */
router.post('/move-to-queue', flowManagerController.moveToQueue);

/**
 * GET /api/v1/flow-manager/daily-usage
 * Get today's daily usage for all accounts
 * 
 * What it does:
 * - Shows connections, messages, InMails sent today
 * - Shows current limits vs usage
 * 
 * Returns: { success, data: { date, accounts } }
 */
router.get('/daily-usage', flowManagerController.getDailyUsage);

export default router;

