import { Router } from 'express';

// Auth routes
import authRoutes from '../modules/auth/index.js';

// Module routes
import linkedinRoutes from '../modules/linkedin/linkedin.routes.js';
import billingRoutes from '../modules/billing/billing.routes.js';
import prospectRoutes from '../modules/prospects/prospect.routes.js';
import scraperRoutes from './v1/scraper.routes.js';
import connectionRoutes from './v1/connections.routes.js';
// import sequencerRoutes from './v1/sequencer.routes.js';
import aiRoutes from '../modules/ai/ai.routes.js';
import analyticsRoutes from '../modules/analytics/analytics.routes.js';
// import tenantRoutes from '../modules/tenants/tenant.routes.js';
import enrichmentRoutes from '../modules/enrichment/enrichment.routes.js';
import webhookRoutes from '../modules/webhooks/webhook.routes.js';
import adminPanelRoutes from '../modules/admin/admin-panel.routes.js';
import sseRoutes from '../modules/SSE/sse.routes.js';
import messagesRoutes from '../modules/messages/message.routes.js';
import scrapperRoutes from '../modules/scrapper/scrapper.routes.js';
import automationRoutes from '../modules/automation/automation.routes.js';
import planRoutes from '../modules/billing/plan/plan.routes.js';
import adminTenantRoutes from '../modules/auth/admin/tenents/admin.tenant.routes.js';
import aiChatRoutes from '../modules/ai-chat/ai-chat.routes.js';
import inmailRoutes from '../modules/inmail/inmail.routes.js';
import flowManagerRoutes from '../modules/flow-manager/flow-manager.routes.js';
import soulScanRoutes from '../modules/soul-scan/soul-scan.routes.js';

const router = Router();

// ============================================================================
// API V1 Routes
// ============================================================================

// Auth (no /v1 prefix for auth)
router.use('/auth', authRoutes);

// Tenant Management
// router.use('/tenants', tenantRoutes);

// LinkedIn/Unipile Integration
router.use('/unipile', linkedinRoutes);
router.use('/sse', sseRoutes);
// Core Modules
router.use('/prospects', prospectRoutes);
router.use('/scraper', scraperRoutes);
router.use('/connections', connectionRoutes);
router.use('/enrichment', enrichmentRoutes);
// router.use('/sequencer', sequencerRoutes);
router.use('/ai', aiRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/billing', billingRoutes);
router.use('/plan', planRoutes); // ✅ REQUIRED
    
router.use('/messages', messagesRoutes);
router.use('/automations', automationRoutes);
router.use('/ai-chat', aiChatRoutes);
router.use('/inmail', inmailRoutes); // Step 9: InMail routes for Open Profile prospects
router.use('/flow-manager', flowManagerRoutes); // Step 10: Daily Flow Assignment management
router.use('/soul-scan', soulScanRoutes); // Soul Scan message review and approval

// Webhooks (no auth required)
router.use('/webhooks', webhookRoutes);
router.use('/scrapper', scrapperRoutes);
// Admin Panel (admin only)
router.use('/admin', adminPanelRoutes);
// Admin Tenant Management (under /admin/tenants)
router.use('/admin/tenants', adminTenantRoutes);

export default router;
