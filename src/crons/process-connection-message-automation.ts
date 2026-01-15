import cron from 'node-cron';
import { prisma, withRetry } from '../db/prisma/client.js';
import { connectionMessageAutomationService } from '../services/connection-message-automation.service.js';

/**
 * Connection Message Automation Cron Job
 * 
 * Automatically processes message automation for accepted connections:
 * 1. Finds newly accepted connections that need Message 1
 * 2. Processes follow-ups that are due (Message 2, 3, LTFU)
 * 3. Handles the complete automation flow
 * 
 * Schedule: Runs every 30 minutes
 */

/**
 * CUTOFF DATE
 * 
 * Only connections accepted AFTER this date will receive automatic messages.
 * This prevents sending messages to previously accepted connections when the feature is enabled.
 * 
 * Set to: January 13, 2026 at 16:00 UTC
 */
const CUTOFF_DATE = new Date('2026-01-13T16:00:00.000Z');

const BATCH_SIZE = 10; // Process up to 10 prospects per run
const DELAY_BETWEEN_PROSPECTS_MS = 5000; // 5 seconds between each

let isProcessing = false;

/**
 * Start the connection message automation cron
 */
export function startConnectionMessageAutomationCron() {
  // Run every 5 minutes to catch new connections quickly
  cron.schedule('*/5 * * * *', async () => {
    console.log('[Connection Message Automation] 🚀 Starting automation processing...');
    await processAutomation();
  });

  // Also run immediately on startup to process any pending connections
  console.log('[Connection Message Automation] Running initial check on startup...');
  processAutomation().catch((error) => {
    console.error('[Connection Message Automation] Error on startup:', error.message);
  });

  console.log('✅ Connection Message Automation cron started (runs every 5 minutes)');
}

/**
 * Main processing function
 */
async function processAutomation() {
  if (isProcessing) {
    console.log('[Connection Message Automation] ⚠️ Already processing, skipping...');
    return;
  }

  isProcessing = true;

  try {
    // Step 1: Process newly accepted connections (need Message 1)
    await processNewConnections();

    // Step 2: Process follow-ups that are due
    await processDueFollowUps();

    console.log('[Connection Message Automation] ✅ Processing completed');
  } catch (error: any) {
    console.error('[Connection Message Automation] ❌ Error:', error.message);
  } finally {
    isProcessing = false;
  }
}

/**
 * Process newly accepted connections that need Message 1
 */
async function processNewConnections() {
  console.log('[Connection Message Automation] Processing new connections...');

  // Find prospects that need Message 1:
  // 1. Connection accepted but no message sent yet
  // 2. Connection accepted AFTER the cutoff date (January 13, 2026 16:00 UTC)
  // 3. NOT pending Soul Scan review (to prevent duplicate messages)
  const newConnections = await withRetry(() => prisma.prospect.findMany({
    where: {
      status: 'ACCEPTED_REQUEST',
      messagesSentCount: 0,
      connectionAcceptedAt: { 
        not: null,
        gte: CUTOFF_DATE, // Only process connections accepted after cutoff date
      },
      hasReplied: false,
      pausedAutomation: false,
      // CRITICAL: Skip prospects that have Soul Scan messages pending review
      // This prevents duplicate messages when both systems process the same prospect
      reviewRequired: false, // Don't process if Soul Scan message is pending approval
      adjustedMessage1: null, // Don't process if Soul Scan has already generated a message
      sentFirstMessage: false, // Don't process if message was already sent (via Soul Scan or other)
      firstMessageSentAt: null, // Additional check to ensure no message was sent
    },
    take: BATCH_SIZE,
    orderBy: { connectionAcceptedAt: 'asc' },
    include: {
      linkedInAccount: true,
    },
  }));

  console.log(`[Connection Message Automation] Found ${newConnections.length} new connections to process`);

  for (const prospect of newConnections) {
    try {
      console.log(`[Connection Message Automation] Processing prospect: ${prospect.fullName} (${prospect.id})`);
      
      const result = await connectionMessageAutomationService.handleConnectionAccepted({
        prospectId: prospect.id,
        tenantId: prospect.tenantId,
        linkedInAccountId: prospect.linkedInAccountId,
      });

      if (result.success) {
        console.log(`[Connection Message Automation] ✅ Successfully sent Message 1 to ${prospect.fullName}`);
      } else if (result.retry) {
        console.log(`[Connection Message Automation] ⏳ Will retry later for ${prospect.fullName}: ${result.reason}`);
      } else {
        console.log(`[Connection Message Automation] ⏭️ Skipped ${prospect.fullName}: ${result.reason}`);
      }

      // Delay between prospects
      await delay(DELAY_BETWEEN_PROSPECTS_MS);
    } catch (error: any) {
      console.error(`[Connection Message Automation] ❌ Error processing prospect ${prospect.id}:`, error.message);
      // Continue with next prospect even if one fails
    }
  }
}

/**
 * Process follow-ups that are due
 */
async function processDueFollowUps() {
  console.log('[Connection Message Automation] Processing due follow-ups...');

  const now = new Date();
  const dueFollowUps = await withRetry(() => prisma.prospect.findMany({
    where: {
      nextFollowUpAt: { lte: now },
      hasReplied: false,
      pausedAutomation: false,
      followUpStage: {
        in: ['MESSAGE_1_SENT', 'MESSAGE_2_SENT', 'MESSAGE_3_SENT', 'LTFU_ACTIVE'],
      },
    },
    take: BATCH_SIZE,
    orderBy: { nextFollowUpAt: 'asc' },
  }));

  console.log(`[Connection Message Automation] Found ${dueFollowUps.length} due follow-ups`);

  for (const prospect of dueFollowUps) {
    try {
      const currentStage = prospect.followUpStage as 'MESSAGE_1_SENT' | 'MESSAGE_2_SENT' | 'MESSAGE_3_SENT';
      
      await connectionMessageAutomationService.processFollowUp({
        prospectId: prospect.id,
        tenantId: prospect.tenantId,
        currentStage,
      });

      // Delay between prospects
      await delay(DELAY_BETWEEN_PROSPECTS_MS);
    } catch (error: any) {
      console.error(`[Connection Message Automation] Error processing follow-up for prospect ${prospect.id}:`, error.message);
    }
  }
}

/**
 * Helper: Delay function
 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Manual trigger for testing
 */
export async function triggerConnectionMessageAutomation() {
  console.log('[Connection Message Automation] 🔧 Manual trigger initiated...');
  await processAutomation();
  console.log('[Connection Message Automation] 🔧 Manual trigger completed');
}
