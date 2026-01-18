/**
 * Cron Jobs Registry - UPDATED
 * Initialize all scheduled tasks
 */

import { startConnectionSyncCron, triggerConnectionSync } from './sync-accepted-connections.js';
import { startWebhookCleanupCron } from './cleanup-old-webhooks.js';
import { startUsageLimitsCron } from './update-usage-limits.js';
import { startResetDailyLimitsCron } from './reset-daily-limits.js';
import { startSalesNavScrapingCron } from './process-sales-nav-scraping.js';
import { startEnrichAcceptedConnectionsCron } from './enrich-accepted-connections.js';
import {
  startAIProfileAnalysisCron,
  triggerProfileAnalysis,
  analyzeProspectById,
  getProspectsPendingAnalysis,
} from './process-ai-profile-analysis.js';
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
import {
  startDailyFlowAssignmentCron,
  triggerFlowAssignment,
  assignDailyFlows,
  getTodayFlowStatus,
  getFlowAssignmentHistory,
} from './process-daily-flow-assignment.js';

// Step 9: InMail cron imports (Open Profiles - FREE credits)
import {
  startInmailGenerationCron,
  triggerInmailGeneration,
  getInmailGenerationStats,
} from './process-inmail-generation.js';
import {
  startInmailSendingCron,
  triggerInmailSending,
  sendSingleInmail,
} from './process-inmail-sending.js';
import {
  startInmailFollowUpCron,
  triggerInmailFollowUpCheck,
  processFollowUpInmail,
  getFollowUpStats,
} from './process-inmail-followup.js';

// Step 9D: Closed Profile InMail (PAID credits) - NEW
import {
  startClosedProfileInmailCron,
  triggerClosedProfileInmail,
  getClosedProfileInmailStats,
} from './process-closed-profile-inmail.js';

// Step 9E: Rejected Connection → PAID InMail Router - NEW
import {
  startRejectedConnectionInmailRouter,
  triggerRejectedConnectionInmailRouting,
} from './process-rejected-connection-inmail.js';

// NEW: Master InMail Automation System
import {
  startInmailAutomationMasterCron,
  triggerInmailAutomation,
} from './inmail-automation-master.cron.js';

// NEW: InMail Limit Reset
import {
  startResetInmailLimitsCron,
  triggerInmailLimitReset,
} from './reset-inmail-limits.js';

import {
  startAcceptedConnectionMessageCron,
  triggerAcceptedConnectionMessageProcessing,
  getProspectsPendingWelcomeMessage,
  getWelcomeMessageStats,
} from './process-accepted-connection-messages.js';
import { startAutomationMonitorCron } from './automation-monitor.cron.js';
import { startAutomationTriggerCron } from './trigger-automation.cron.js';
import { startCatchupFetchCron, triggerCatchupFetchManually } from './process-catchup-fetch.js';
import { startConnectionMessageAutomationCron, triggerConnectionMessageAutomation } from './process-connection-message-automation.js';

export function startAllCronJobs() {
  console.log('🕐 Starting all cron jobs...');

  // Step 10: Daily Flow Assignment - MUST RUN FIRST to queue prospects for the day
  startDailyFlowAssignmentCron(); // Step 10: Flow Manager (runs at 7:00 AM - assigns daily flows)

  startConnectionSyncCron(); // Step 5: Sync accepted connections (runs every 2-4 hours)
  startWebhookCleanupCron();
  startUsageLimitsCron();
  startResetDailyLimitsCron();
  startSalesNavScrapingCron(); // Step 2: Sales Navigator scraping (runs every 4 hours)
  startEnrichAcceptedConnectionsCron(); // Step 3: Enrich accepted connections with attendee_id (runs every 30 mins)
  startAIProfileAnalysisCron(); // Step 6: AI Profile Analysis (runs every 15 minutes)
  startAIMessageGenerationCron(); // Step 7: AI Message Generation (runs at 9:00 AM and 5:30 PM)
  startMessageSendingCron(); // Step 8: Message Sending (runs at 9:30 AM, 1:00 PM, 4:30 PM + every 30 mins)

  // Step 9: InMail crons (Open Profiles - FREE InMail credits)
  startInmailGenerationCron(); // Step 9A: InMail Generation for Open Profiles (runs at 9:30 AM and 6:00 PM)
  startInmailSendingCron(); // Step 9B: InMail Sending for Open Profiles (runs every 2 hours during business hours)
  startInmailFollowUpCron(); // Step 9C: InMail Follow-up (runs daily at 10:00 AM)

  // Step 9D: Closed Profile InMail (PAID credits) - NEW
  startClosedProfileInmailCron(); // Step 9D: InMail Sending for Closed Profiles (runs at 10:00 AM, 1:30 PM, 4:30 PM)

  // Step 9E: Rejected Connection → PAID InMail Router - NEW
  startRejectedConnectionInmailRouter(); // Step 9E: Routes rejected/failed connections to PAID InMail (runs daily at 11:00 AM)

  // NEW: Master InMail Automation System (comprehensive workflow)
  startInmailAutomationMasterCron(); // Master InMail Automation: Profile detection, connections, InMails, follow-ups (runs every 2 hours)

  // NEW: InMail Limit Reset
  startResetInmailLimitsCron(); // Reset daily InMail limits (runs hourly)

  // Soul Scan Welcome Messages - ENABLED for NEW connections only (after cutoff date)
  // IMPORTANT: Messages are GENERATED and require user review/approval - NOT auto-sent
  startAcceptedConnectionMessageCron(); // Analyzes profile + GENERATES Soul Scan messages (requires user approval before sending)

  // Automation Lifecycle Monitor - Recovery cron for stuck jobs
  startAutomationMonitorCron(); // Runs every 15 minutes

  // Automation Trigger - Auto-start automation for ready prospects
  startAutomationTriggerCron(); // Runs every hour

  // Catchup Fetch - Fetches anniversary/catchup data from LinkedIn API
  startCatchupFetchCron(); // Runs every hour, executes randomly between 12-24 hours after last run

  // Connection Message Automation - Automatically sends messages when connections are accepted
  startConnectionMessageAutomationCron(); // Runs every 30 minutes

  console.log('✅ All cron jobs started');
  console.log('💰 Step 9D: Closed Profile InMail (PAID credits) is now ACTIVE');
  console.log('🔄 Step 9E: Rejected Connection → PAID InMail Router is now ACTIVE');
  console.log(
    '🔮 Soul Scan Message Generation is ENABLED for NEW connections only (after Jan 13, 2026 16:00 UTC)',
  );
  console.log(
    '   ⚠️  Soul Scan messages require user review/approval before sending - NOT auto-sent',
  );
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
  // Step 9: InMail exports (Open Profiles - FREE)
  startInmailGenerationCron,
  triggerInmailGeneration,
  getInmailGenerationStats,
  startInmailSendingCron,
  triggerInmailSending,
  sendSingleInmail,
  startInmailFollowUpCron,
  triggerInmailFollowUpCheck,
  processFollowUpInmail,
  getFollowUpStats,
  // Step 9D: Closed Profile InMail exports (PAID) - NEW
  startClosedProfileInmailCron,
  triggerClosedProfileInmail,
  getClosedProfileInmailStats,
  // Step 9E: Rejected Connection → PAID InMail Router exports - NEW
  startRejectedConnectionInmailRouter,
  triggerRejectedConnectionInmailRouting,
  // NEW: Master InMail Automation exports
  startInmailAutomationMasterCron,
  triggerInmailAutomation,
  // NEW: InMail Limit Reset exports
  startResetInmailLimitsCron,
  triggerInmailLimitReset,
  // Step 10: Daily Flow Assignment exports
  startDailyFlowAssignmentCron,
  triggerFlowAssignment,
  assignDailyFlows,
  getTodayFlowStatus,
  getFlowAssignmentHistory,
  // Welcome Message for Accepted Connections exports
  startAcceptedConnectionMessageCron,
  triggerAcceptedConnectionMessageProcessing,
  getProspectsPendingWelcomeMessage,
  getWelcomeMessageStats,
  // Automation Monitor exports
  startAutomationMonitorCron,
  startAutomationTriggerCron,
  // Catchup Fetch exports
  startCatchupFetchCron,
  triggerCatchupFetchManually,
  // Connection Message Automation exports
  startConnectionMessageAutomationCron,
  triggerConnectionMessageAutomation,
};
