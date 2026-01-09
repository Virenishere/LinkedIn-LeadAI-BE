/**
 * Cron Jobs Registry
 * Initialize all scheduled tasks
 */

import { startConnectionSyncCron, triggerConnectionSync } from './sync-accepted-connections.js';
import { startWebhookCleanupCron } from './cleanup-old-webhooks.js';
import { startUsageLimitsCron } from './update-usage-limits.js';
import { startResetDailyLimitsCron } from './reset-daily-limits.js';
import { startSalesNavScrapingCron } from './process-sales-nav-scraping.js';
import { startEnrichAcceptedConnectionsCron } from './enrich-accepted-connections.js';
import { startAIProfileAnalysisCron, triggerProfileAnalysis, analyzeProspectById, getProspectsPendingAnalysis } from './process-ai-profile-analysis.js';
import { 
  startAIMessageGenerationCron, 
  triggerMessageGeneration, 
  generateMessagesForProspect,
  getProspectsPendingMessageGeneration,
  getProspectsReadyToSend,
} from './process-ai-message-generation.js';
import {
  startMessageSendingCron,
  triggerMessageSending,
  getMessageSendingStats,
  getProspectsPendingMessages,
} from './process-message-sending.js';

export function startAllCronJobs() {
  console.log('🕐 Starting all cron jobs...');

  startConnectionSyncCron(); // Step 5: Sync accepted connections (runs every 2-4 hours)
  startWebhookCleanupCron();
  startUsageLimitsCron();
  startResetDailyLimitsCron();
  startSalesNavScrapingCron(); // Step 2: Sales Navigator scraping (runs every 4 hours)
  startEnrichAcceptedConnectionsCron(); // Step 3: Enrich accepted connections with attendee_id (runs every 30 mins)
  startAIProfileAnalysisCron(); // Step 6: AI Profile Analysis (runs every 15 minutes)
  startAIMessageGenerationCron(); // Step 7: AI Message Generation (runs at 9:00 AM and 5:30 PM)
  startMessageSendingCron(); // Step 8: Message Sending (runs at 9:30 AM, 1:00 PM, 4:30 PM + every 30 mins)

  console.log('✅ All cron jobs started');
}

export { 
  startConnectionSyncCron,
  triggerConnectionSync, // Step 5: Manual trigger for connection sync
  startWebhookCleanupCron, 
  startUsageLimitsCron, 
  startResetDailyLimitsCron,
  startSalesNavScrapingCron,
  startEnrichAcceptedConnectionsCron,
  // Step 6: AI Profile Analysis exports
  startAIProfileAnalysisCron,
  triggerProfileAnalysis,
  analyzeProspectById,
  getProspectsPendingAnalysis,
  // Step 7: AI Message Generation exports
  startAIMessageGenerationCron,
  triggerMessageGeneration,
  generateMessagesForProspect,
  getProspectsPendingMessageGeneration,
  getProspectsReadyToSend,
  // Step 8: Message Sending exports
  startMessageSendingCron,
  triggerMessageSending,
  getMessageSendingStats,
  getProspectsPendingMessages,
};
