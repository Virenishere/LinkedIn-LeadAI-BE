/**
 * Cron Jobs Registry
 * Initialize all scheduled tasks
 */

import { startConnectionSyncCron } from './sync-accepted-connections.js';
import { startWebhookCleanupCron } from './cleanup-old-webhooks.js';
import { startUsageLimitsCron } from './update-usage-limits.js';
import { startResetDailyLimitsCron } from './reset-daily-limits.js';
import { startSalesNavScrapingCron } from './process-sales-nav-scraping.js';
import { startEnrichAcceptedConnectionsCron } from './enrich-accepted-connections.js';

export function startAllCronJobs() {
  console.log('🕐 Starting all cron jobs...');

  startConnectionSyncCron();
  startWebhookCleanupCron();
  startUsageLimitsCron();
  startResetDailyLimitsCron();
  startSalesNavScrapingCron(); // Step 2: Sales Navigator scraping (runs every 4 hours)
  startEnrichAcceptedConnectionsCron(); // Step 3: Enrich accepted connections with attendee_id (runs every 30 mins)

  console.log('✅ All cron jobs started');
}

export { 
  startConnectionSyncCron, 
  startWebhookCleanupCron, 
  startUsageLimitsCron, 
  startResetDailyLimitsCron,
  startSalesNavScrapingCron,
  startEnrichAcceptedConnectionsCron,
};
