/**
 * Cron Jobs Registry
 * Initialize all scheduled tasks
 */

import { startConnectionSyncCron } from './sync-accepted-connections.js';
import { startWebhookCleanupCron } from './cleanup-old-webhooks.js';
import { startUsageLimitsCron } from './update-usage-limits.js';
import { startResetDailyLimitsCron } from './reset-daily-limits.js';

export function startAllCronJobs() {
  console.log('🕐 Starting all cron jobs...');

  startConnectionSyncCron();
  startWebhookCleanupCron();
  startUsageLimitsCron();
  startResetDailyLimitsCron();

  console.log('✅ All cron jobs started');
}

export { startConnectionSyncCron, startWebhookCleanupCron, startUsageLimitsCron, startResetDailyLimitsCron };
