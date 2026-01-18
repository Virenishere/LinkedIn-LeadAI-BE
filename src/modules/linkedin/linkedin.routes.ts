import { Router } from 'express';
import { linkedinController } from './linkedin.controller.js';
import { searchAutomationController } from './search-automation.controller.js';
import { authMiddleware } from '../../middlewares/auth.middleware.js';
import { linkedInScrapingController } from './linkedin-scraping.controller.js';
import { catchupController } from './catchup.controller.js';

console.log('✅ Catchup controller imported');

const router = Router();

// ============================================================================
// Hosted Auth Wizard Endpoints (New - Recommended)
// ============================================================================

/**
 * POST /api/v1/unipile/auth/linkedin
 * Generate Hosted Auth Wizard link for LinkedIn connection
 * Requires authentication
 */
router.post('/auth/linkedin', authMiddleware(true), (req, res) =>
  linkedinController.generateAuthLink(req, res),
);


/**
 * 🔐 One-time setup
 * Opens browser → manual login → saves cookies
 */
router.post(
  '/linkedin/sales/setup',
  authMiddleware(true),
  linkedInScrapingController.setupSession
);

/**
 * 🔍 Scrape prospects from Sales Navigator
 * Uses XHR interception (stable)
 */
router.post(
  '/linkedin/sales/scrape',
  authMiddleware(true),
  linkedInScrapingController.scrapeSalesNav
);

/**
 * 📊 Check scraper status
 * Shows cursor pagination status and recent searches
 */
router.get(
  '/linkedin/sales/status',
  authMiddleware(true),
  linkedInScrapingController.getStatus
);

/**
 * 📍 Get cursor status for a search
 * GET /api/v1/unipile/linkedin/sales/cursor
 * Query params: ?keywords=xxx&accountId=xxx
 * Returns pagination status for a specific search
 */
router.get(
  '/linkedin/sales/cursor',
  authMiddleware(true),
  linkedInScrapingController.getCursorStatus
);

/**
 * 🔄 Reset cursor for a search (start over)
 * POST /api/v1/unipile/linkedin/sales/cursor/reset
 * Body: { automationId: string }
 * Resets pagination to start from the beginning
 */
router.post(
  '/linkedin/sales/cursor/reset',
  authMiddleware(true),
  linkedInScrapingController.resetCursor
);

/**
 * 📋 Get all search automations for the user
 * GET /api/v1/unipile/linkedin/sales/automations
 * Returns list of all search automations with their cursor status
 */
router.get(
  '/linkedin/sales/automations',
  authMiddleware(true),
  linkedInScrapingController.getAutomations
);

/**
 * 👥 Get prospects for a specific automation
 * GET /api/v1/unipile/linkedin/sales/automations/:automationId/prospects
 * Query params: ?limit=50&offset=0&status=IN_PIPELINE
 */
router.get(
  '/linkedin/sales/automations/:automationId/prospects',
  authMiddleware(true),
  linkedInScrapingController.getAutomationProspects
);

/**
 * 📊 Get detailed automation info with daily stats breakdown
 * GET /api/v1/unipile/linkedin/sales/automations/:automationId/details
 * Shows day-by-day activity for the automation including:
 * - Daily prospects scraped
 * - Daily connections sent/accepted
 * - Daily messages sent (first, second, third)
 * - Daily InMails sent/replied
 */
router.get(
  '/linkedin/sales/automations/:automationId/details',
  authMiddleware(true),
  linkedInScrapingController.getAutomationDetails
);
/**
 * GET /api/v1/unipile/auth/linkedin
 * Generate Hosted Auth Wizard link for LinkedIn connection (GET version)
 * Query params:
 *  - type=create | reconnect
 *  - accountId (optional, for reconnect)
 */
router.get('/auth/linkedin', (req, res) => linkedinController.generateAuthLinkGet(req, res));
/**
 * POST /api/v1/unipile/auth/reconnect
 * Generate Hosted Auth Wizard link for reconnecting an existing account
 * Requires authentication
 */
router.post('/auth/reconnect', authMiddleware(true), (req, res) =>
  linkedinController.reconnectAccount(req, res),
);

// ============================================================================
// LinkedIn Lead Search & Outreach
// ============================================================================

/**
 * 🔍 Search LinkedIn / Sales Navigator Leads
 * POST /api/v1/unipile/linkedin/search
 */
router.post('/linkedin/search', authMiddleware(true), linkedinController.searchLeads);

/**
 * 🤖 Search Automation Endpoints
 */

/**
 * Activate Search Automation
 * POST /api/v1/unipile/linkedin/search/automation/activate
 */
router.post(
  '/linkedin/search/automation/activate',
  authMiddleware(true),
  searchAutomationController.activateAutomation
);

/**
 * Deactivate Search Automation
 * POST /api/v1/unipile/linkedin/search/automation/:automationId/deactivate
 */
router.post(
  '/linkedin/search/automation/:automationId/deactivate',
  authMiddleware(true),
  searchAutomationController.deactivateAutomation
);

/**
 * Get All Search Automations with Monitoring Stats
 * GET /api/v1/unipile/linkedin/search/automation
 */
router.get(
  '/linkedin/search/automation',
  authMiddleware(true),
  searchAutomationController.getAutomations
);

/**
 * Get Detailed Monitoring for a Specific Automation
 * GET /api/v1/unipile/linkedin/search/automation/:automationId/monitoring
 */
router.get(
  '/linkedin/search/automation/:automationId/monitoring',
  authMiddleware(true),
  searchAutomationController.getAutomationMonitoring
);

/**
 * Pause Search Automation
 * POST /api/v1/unipile/linkedin/search/automation/:automationId/pause
 */
router.post(
  '/linkedin/search/automation/:automationId/pause',
  authMiddleware(true),
  searchAutomationController.pauseAutomation
);

/**
 * Resume Search Automation
 * POST /api/v1/unipile/linkedin/search/automation/:automationId/resume
 */
router.post(
  '/linkedin/search/automation/:automationId/resume',
  authMiddleware(true),
  searchAutomationController.resumeAutomation
);

/**
 * Delete Search Automation
 * DELETE /api/v1/unipile/linkedin/search/automation/:automationId
 */
router.delete(
  '/linkedin/search/automation/:automationId',
  authMiddleware(true),
  searchAutomationController.deleteAutomation
);

/**
 * 🤝 Send LinkedIn Connection Invitation
 * POST /api/v1/unipile/linkedin/invite
 */
router.post('/linkedin/invite', authMiddleware(true), linkedinController.sendInvitation);

/**
 * 📋 Get All Sent Invitations
 * GET /api/v1/unipile/linkedin/invitations/sent
 * Query params:
 *   - accountId (optional): Specific account ID
 *   - cursor (optional): Pagination cursor
 *   - limit (optional): Number of items (1-100, default: 10)
 */
router.get(
  '/linkedin/invitations/sent',
  authMiddleware(true),
  linkedinController.getSentInvitations,
);


/**
 * 📜 Get Comprehensive Invitation History
 * GET /api/v1/unipile/linkedin/invitations/history
 * Query params:
 *   - accountId (optional): Specific account ID
 *   - limit (optional): Number of items (1-100, default: 50)
 *   - includeAccepted (optional): Check acceptance status (default: true)
 * 
 * Returns:
 *   - sent: All sent invitations
 *   - received: All received invitation requests
 *   - accepted: Invitations that were accepted (user is now a follower)
 *   - pending: Invitations still waiting for response
 *   - total counts for each category
 */
router.get(
  '/linkedin/invitations/history',
  authMiddleware(true),
  linkedinController.getInvitationHistory,
);
/**
 * 💬 Send LinkedIn Message
 * POST /api/v1/unipile/linkedin/message
 */
router.post('/linkedin/message', authMiddleware(true), linkedinController.sendMessage);

/**
 * 🔔 Unipile → LinkedIn Account Events (Webhook)
 * POST /api/v1/unipile/linkedin/account-events
 */
router.post('/linkedin/account-events', linkedinController.accountEvents);

/**
 * 📥 Get LinkedIn Connection Requests
 * GET /api/v1/unipile/linkedin/connection-requests
 */
router.get(
  '/linkedin/connection-requests',
  authMiddleware(true),
  linkedinController.getConnectionRequests,
);

/**
 * POST /api/v1/unipile/auth/callback
 * Webhook callback from Unipile after account connection
 * No authentication required (called by Unipile)
 */
router.post('/auth/callback', (req, res) => linkedinController.authCallback(req, res));

// ============================================================================
// Legacy Endpoints (Old method - using credentials)
// ============================================================================

/**
 * POST /api/v1/unipile/linkedin/connect
 * Connect LinkedIn account using credentials (legacy method)
 * @deprecated Use /auth/linkedin with Hosted Auth Wizard instead
 */
router.post('/linkedin/connect', linkedinController.connect);

/**
 * POST /api/v1/unipile/linkedin/webhook
 * Webhook endpoint for Unipile events (general webhooks)
 */
router.post('/linkedin/webhook', linkedinController.webhook);




/**
 * 👤 Get LinkedIn Followers
 * GET /api/v1/unipile/linkedin/followers
 * Query params:
 *  - accountId (optional)
 *  - cursor (optional)
 *  - limit (optional, default 20)
 */
router.get(
  '/linkedin/followers',
  authMiddleware(true),
  linkedinController.getFollowers,
);


/**
 * GET /api/v1/unipile/linkedin/accounts
 * Get user's LinkedIn accounts
 * Query params: ?details=true to include full Unipile account details
 * Requires authentication
 */
router.get('/linkedin/accounts', authMiddleware(true), (req, res) =>
  linkedinController.getAccounts(req, res),
);

/**
 * GET /api/v1/unipile/linkedin/salesnav/status
 * Check if user has Sales Navigator enabled
 * Query params: ?accountId=xxx (optional, to check specific account)
 * Requires authentication
 */
router.get('/linkedin/salesnav/status', authMiddleware(true), (req, res) =>
  linkedinController.checkSalesNavigatorStatus(req, res),
);

// In linkedin.routes.ts - Updated connections route

/**
 * 👥 Get LinkedIn Connections
 * GET /api/v1/unipile/linkedin/connections
 * Note: This endpoint requires LinkedIn Premium or Sales Navigator
 */
router.get('/linkedin/connections', authMiddleware(true), linkedinController.getMutualConnections);

// Alternative route name for backwards compatibility
router.get('/linkedin/friends', authMiddleware(true), linkedinController.getMutualConnections);

// // In routes
// router.get('/linkedin/connections/test', authMiddleware(true),
//   (req, res) => linkedinController.testConnectionsEndpoint(req, res)
// );

/**
 * POST /api/v1/unipile/linkedin/accounts/sync
 * Manually sync all Unipile accounts to database
 * Fetches all accounts from Unipile and creates/updates them
 * Requires authentication
 */
router.post('/linkedin/accounts/sync', authMiddleware(true), (req, res) =>
  linkedinController.syncAllAccounts(req, res),
);

/**
 * POST /api/v1/unipile/linkedin/accounts/:accountId/disconnect
 * Disconnect (deactivate) a LinkedIn account
 * Marks the account as inactive but doesn't delete it
 * Requires authentication
 */
router.post('/linkedin/accounts/:accountId/disconnect', authMiddleware(true), (req, res) =>
  linkedinController.disconnectAccount(req, res),
);

/**
 * POST /api/v1/unipile/linkedin/accounts/:accountId/update-type
 * Manually update account type (admin/testing)
 * Body: { accountType: "SALES_NAVIGATOR" | "PREMIUM" | "BASIC" }
 * Requires authentication
 */
router.post('/linkedin/accounts/:accountId/update-type', authMiddleware(true), (req, res) =>
  linkedinController.updateAccountType(req, res),
);

/**
 * POST /api/v1/unipile/linkedin/accounts/:accountId/refresh-type
 * Re-detect account type from Unipile data
 * Requires authentication
 */
router.post('/linkedin/accounts/:accountId/refresh-type', authMiddleware(true), (req, res) =>
  linkedinController.refreshAccountType(req, res),
);

/**
 * GET /api/v1/unipile/auth/success
 * Handle success callback from frontend after LinkedIn auth
 * Query params: ?account_id=xxx
 * Requires authentication
 */
router.get('/auth/success', authMiddleware(true), (req, res) =>
  linkedinController.handleSuccess(req, res),
);

/**
 * GET /api/v1/unipile/accounts/:accountId/data
 * Get all Unipile data for an account (for admin testing)
 * Requires authentication
 */
router.get('/accounts/:accountId/data', authMiddleware(true), (req, res) =>
  linkedinController.getAccountUnipileData(req, res),
);

// ============================================================================
// Catchup & Anniversary Endpoints
// ============================================================================

console.log('✅ Catchup routes registered');

/**
 * POST /api/v1/unipile/linkedin/catchup/scrape
 * Fetch catchup/anniversary data from LinkedIn API
 * Body: { accountId: string }
 * Requires authentication
 */
router.post('/linkedin/catchup/scrape', authMiddleware(true), (req, res) =>
  catchupController.scrapeCatchup(req, res),
);

/**
 * GET /api/v1/unipile/linkedin/catchup/anniversaries
 * Get all anniversaries
 * Query params: ?sector=xxx&upcoming=true&limit=50&offset=0
 * Requires authentication
 */
router.get('/linkedin/catchup/anniversaries', authMiddleware(true), (req, res) =>
  catchupController.getAnniversaries(req, res),
);

/**
 * POST /api/v1/unipile/linkedin/catchup/get-prospect-id
 * Get or create prospect ID for an anniversary (for use with soul-scan approve API)
 * Body: { anniversaryId: string, accountId: string, message?: string }
 * Requires authentication
 */
router.post('/linkedin/catchup/get-prospect-id', authMiddleware(true), (req, res) =>
  catchupController.getProspectIdForAnniversary(req, res),
);

/**
 * POST /api/v1/unipile/linkedin/catchup/update-status
 * Update anniversary wish status (called after soul-scan approve succeeds)
 * Body: { anniversaryId: string, wishStatus: string, wishMessage?: string }
 * Requires authentication
 */
router.post('/linkedin/catchup/update-status', authMiddleware(true), (req, res) =>
  catchupController.updateAnniversaryStatus(req, res),
);

/**
 * POST /api/v1/unipile/linkedin/catchup/wish
 * Send a wish message for an anniversary
 * Body: { anniversaryId: string, message: string, accountId: string }
 * Requires authentication
 */
router.post('/linkedin/catchup/wish', authMiddleware(true), (req, res) =>
  catchupController.wishAnniversary(req, res),
);

/**
 * POST /api/v1/unipile/linkedin/catchup/generate-wish
 * Generate catchup wish with profile analysis
 * Body: { prospectId: string, anniversaryId: string }
 * Requires authentication
 */
router.post('/linkedin/catchup/generate-wish', authMiddleware(true), (req, res) =>
  catchupController.generateCatchupWish(req, res),
);

/**
 * GET /api/v1/unipile/linkedin/catchup/stats
 * Get catchup statistics
 * Requires authentication
 */
router.get('/linkedin/catchup/stats', authMiddleware(true), (req, res) =>
  catchupController.getStats(req, res),
);

/**
 * GET /api/v1/unipile/linkedin/catchup/test
 * Test endpoint to verify catchup routes are working
 */
router.get('/linkedin/catchup/test', (req, res) => {
  res.json({
    success: true,
    message: 'Catchup routes are working!',
    timestamp: new Date().toISOString(),
  });
});

export default router;
