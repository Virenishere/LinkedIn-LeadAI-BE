import { Router } from "express";
import { linkedinController } from "./linkedin.controller.js";
import { authMiddleware } from "../../middlewares/auth.middleware.js";

const router = Router();

// ============================================================================
// Hosted Auth Wizard Endpoints (New - Recommended)
// ============================================================================

/**
 * POST /api/v1/unipile/auth/linkedin
 * Generate Hosted Auth Wizard link for LinkedIn connection
 * Requires authentication
 */
router.post(
  "/auth/linkedin",
  authMiddleware(true),
  (req, res) => linkedinController.generateAuthLink(req, res)
);

/**
 * POST /api/v1/unipile/auth/reconnect
 * Generate Hosted Auth Wizard link for reconnecting an existing account
 * Requires authentication
 */
router.post(
  "/auth/reconnect",
  authMiddleware(true),
  (req, res) => linkedinController.reconnectAccount(req, res)
);

/**
 * POST /api/v1/unipile/auth/callback
 * Webhook callback from Unipile after account connection
 * No authentication required (called by Unipile)
 */
router.post("/auth/callback", (req, res) => linkedinController.authCallback(req, res));

// ============================================================================
// Legacy Endpoints (Old method - using credentials)
// ============================================================================

/**
 * POST /api/v1/unipile/linkedin/connect
 * Connect LinkedIn account using credentials (legacy method)
 * @deprecated Use /auth/linkedin with Hosted Auth Wizard instead
 */
router.post("/linkedin/connect", linkedinController.connect);

/**
 * POST /api/v1/unipile/linkedin/webhook
 * Webhook endpoint for Unipile events (general webhooks)
 */
router.post("/linkedin/webhook", linkedinController.webhook);

/**
 * GET /api/v1/unipile/linkedin/accounts
 * Get user's LinkedIn accounts
 * Requires authentication
 */
router.get(
  "/linkedin/accounts",
  authMiddleware(true),
  (req, res) => linkedinController.getAccounts(req, res)
);

export default router;
