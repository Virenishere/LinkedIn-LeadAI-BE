import { Router } from "express";
import { authMiddleware } from "../../middlewares/auth.middleware.js";
import { adminPanelController } from "./admin-panel.controller.js";
import { automationMonitorController } from "./automation-monitor.controller.js";

const router = Router();

/**
 * GET /api/v1/admin/linkedin/accounts
 * Get all LinkedIn accounts with user email information (Admin only)
 */
router.get(
  "/linkedin/accounts",
  authMiddleware(true),
  (req, res) => adminPanelController.getAllLinkedInAccounts(req, res)
);

/**
 * POST /api/v1/admin/linkedin/accounts/:accountId/disconnect
 * Disconnect/Disable a LinkedIn account (Admin only)
 */
router.post(
  "/linkedin/accounts/:accountId/disconnect",
  authMiddleware(true),
  (req, res) => adminPanelController.disconnectLinkedInAccount(req, res)
);

/**
 * DELETE /api/v1/admin/linkedin/accounts/:accountId
 * Remove/Delete a LinkedIn account completely (Admin only)
 */
router.delete(
  "/linkedin/accounts/:accountId",
  authMiddleware(true),
  (req, res) => adminPanelController.removeLinkedInAccount(req, res)
);

/**
 * POST /api/v1/admin/linkedin/accounts/:accountId/enable
 * Re-enable a LinkedIn account (Admin only)
 */
router.post(
  "/linkedin/accounts/:accountId/enable",
  authMiddleware(true),
  (req, res) => adminPanelController.enableLinkedInAccount(req, res)
);

/**
 * GET /api/v1/admin/users
 * Get all users with subscription/plan information (Admin only)
 */
router.get(
  "/users",
  authMiddleware(true),
  (req, res) => adminPanelController.getAllUsers(req, res)
);

/**
 * POST /api/v1/admin/users
 * Create a new user (Admin only)
 */
router.post(
  "/users",
  authMiddleware(true),
  (req, res) => adminPanelController.createUser(req, res)
);

/**
 * POST /api/v1/admin/users/:userId/disconnect
 * Disconnect/Remove a user (Admin only)
 */
router.post(
  "/users/:userId/disconnect",
  authMiddleware(true),
  (req, res) => adminPanelController.disconnectUser(req, res)
);

/**
 * DELETE /api/v1/admin/users/:userId
 * Remove/Delete a user completely (Admin only)
 */
router.delete(
  "/users/:userId",
  authMiddleware(true),
  (req, res) => adminPanelController.removeUser(req, res)
);

/**
 * GET /api/v1/admin/billing/invoices
 * Get all invoices with user and plan information (Admin only)
 */
router.get(
  "/billing/invoices",
  authMiddleware(true),
  (req, res) => adminPanelController.getAllInvoices(req, res)
);

/**
 * POST /api/v1/admin/users/:userId/signup-link
 * Resend signup link for a paid user (Admin only)
 */
router.post(
  "/users/:userId/signup-link",
  authMiddleware(true),
  (req, res) => adminPanelController.resendSignupLinkForUser(req, res)
);

/**
 * POST /api/v1/admin/tenants/:tenantId/transfer-ownership
 * Transfer ownership of a tenant to another user (Admin only)
 */
router.post(
  "/tenants/:tenantId/transfer-ownership",
  authMiddleware(true),
  (req, res) => adminPanelController.transferOwnership(req, res)
);

// ============================================================================
// AUTOMATION MONITOR ROUTES
// ============================================================================

/**
 * GET /api/v1/admin/automation/overview
 * Get comprehensive automation status for all 12 steps (Admin only)
 */
router.get(
  "/automation/overview",
  authMiddleware(true),
  (req, res) => automationMonitorController.getOverview(req, res)
);

/**
 * GET /api/v1/admin/automation/step/:stepNumber
 * Get detailed status for a specific step (Admin only)
 */
router.get(
  "/automation/step/:stepNumber",
  authMiddleware(true),
  (req, res) => automationMonitorController.getStepDetails(req, res)
);

/**
 * GET /api/v1/admin/automation/funnel
 * Get funnel analytics (Admin only)
 */
router.get(
  "/automation/funnel",
  authMiddleware(true),
  (req, res) => automationMonitorController.getFunnelAnalytics(req, res)
);

/**
 * POST /api/v1/admin/automation/trigger/:jobName
 * Manually trigger a cron job (Admin only)
 */
router.post(
  "/automation/trigger/:jobName",
  authMiddleware(true),
  (req, res) => automationMonitorController.triggerCronJob(req, res)
);

export default router;
