import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { linkedinService } from '../modules/linkedin/linkedin.service.js';
import { followUpCalculatorService } from '../modules/webhooks/followup-calculator.service.js';
import { LINKEDIN_LIMITS, getLimitsForAccount } from '../config/linkedin-limits.js';
import type { ProspectStatus } from '../types/prisma.js';
import { updateDailyStats } from '../modules/linkedin/linkedin-scraping.controller.js';

/**
 * Step 8: Sending Messages - The "Message Dispatcher"
 * 
 * This cron job handles automated LinkedIn message sending with:
 * - First messages to READY_TO_SEND prospects
 * - Second messages (follow-ups) to MESSAGE_1_SENT prospects
 * - Third messages (final follow-ups) to MESSAGE_2_SENT prospects
 * - Random delays (1-3 minutes between messages)
 * - Daily message limits enforcement
 * - hasReplied check (won't send more if they replied)
 * - Self-restart logic (processes next person after each message)
 * 
 * Triggers:
 * - 9:30 AM (Mon-Sat)
 * - 1:00 PM (Mon-Sat)
 * - 4:30 PM (Mon-Sat)
 * 
 * Timing Between Messages:
 * - Message 1 → Message 2: 2 days (first follow-up)
 * - Message 2 → Message 3: 7 days (second follow-up, 1 week)
 * - After Message 3: 7 days (LTFU)
 */

// Flag to track if processing is currently running (for self-restart)
let isProcessing = false;

// Configuration
const MESSAGE_TIMING = {
  FIRST_TO_SECOND_DAYS: 2,   // Message 1 → Message 2: 2 days (first follow-up)
  SECOND_TO_THIRD_DAYS: 7,   // Message 2 → Message 3: 7 days (second follow-up, 1 week)
  AFTER_THIRD_DAYS: 7,       // After Message 3: 7 days (LTFU)
};

/**
 * Get random integer between min and max (inclusive)
 */
function getRandomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Wait for specified milliseconds
 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Get random delay between 1-3 minutes (60,000 - 180,000 ms)
 * This mimics human-like behavior to avoid LinkedIn rate limits
 */
function getHumanLikeDelay(): number {
  return getRandomInt(60000, 180000); // 1-3 minutes in milliseconds
}

/**
 * Check if it's a weekday (Mon-Sat, not Sunday)
 */
function isWeekday(): boolean {
  const day = new Date().getDay();
  return day >= 1 && day <= 6; // 1=Monday, 6=Saturday
}

/**
 * Get or create daily usage record for tracking message limits
 */
async function getOrCreateDailyUsage(linkedInAccountId: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  let usage = await prisma.dailyAccountUsage.findUnique({
    where: {
      linkedInAccountId_date: {
        linkedInAccountId,
        date: today,
      },
    },
  });
  
  if (!usage) {
    usage = await prisma.dailyAccountUsage.create({
      data: {
        linkedInAccountId,
        date: today,
        connectionsSent: 0,
        inMailsSent: 0,
        messagesSent: 0,
        hourlyConnectionsSent: 0,
        lastHourlyResetAt: new Date(),
        hourlyLimit: 15,
        dailyLimit: 35,
        postsLikedToday: 0,
      },
    });
  }
  
  return usage;
}

/**
 * Check if we can send more messages (daily limits)
 */
async function canSendMoreMessages(linkedInAccountId: string): Promise<{
  canSend: boolean;
  reason?: string;
  remaining: number;
  limit: number;
}> {
  const usage = await getOrCreateDailyUsage(linkedInAccountId);
  
  // Get account type to determine limit
  const account = await prisma.linkedInAccount.findUnique({
    where: { id: linkedInAccountId },
    select: { accountType: true },
  });
  
  const accountType = account?.accountType || 'BASIC';
  const limits = LINKEDIN_LIMITS[accountType as keyof typeof LINKEDIN_LIMITS] || LINKEDIN_LIMITS.BASIC;
  const dailyMessageLimit = limits.dailyMessages;
  
  const messagesSent = usage.messagesSent || 0;
  const remaining = Math.max(0, dailyMessageLimit - messagesSent);
  
  if (remaining <= 0) {
    return {
      canSend: false,
      reason: `Daily message limit reached (${messagesSent}/${dailyMessageLimit})`,
      remaining: 0,
      limit: dailyMessageLimit,
    };
  }
  
  return {
    canSend: true,
    remaining,
    limit: dailyMessageLimit,
  };
}

/**
 * Increment message count for daily tracking
 */
async function incrementMessageCount(linkedInAccountId: string): Promise<void> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  await prisma.dailyAccountUsage.upsert({
    where: {
      linkedInAccountId_date: {
        linkedInAccountId,
        date: today,
      },
    },
    create: {
      linkedInAccountId,
      date: today,
      messagesSent: 1,
    },
    update: {
      messagesSent: { increment: 1 },
    },
  });
}

/**
 * Calculate next follow-up date based on message sequence
 */
function calculateNextFollowUpDate(messageSequence: 1 | 2 | 3): Date {
  const now = new Date();
  let daysToAdd: number;
  
  switch (messageSequence) {
    case 1:
      daysToAdd = MESSAGE_TIMING.FIRST_TO_SECOND_DAYS;
      break;
    case 2:
      daysToAdd = MESSAGE_TIMING.SECOND_TO_THIRD_DAYS;
      break;
    case 3:
      daysToAdd = MESSAGE_TIMING.AFTER_THIRD_DAYS;
      break;
  }
  
  const followUpDate = new Date(now.getTime() + daysToAdd * 24 * 60 * 60 * 1000);
  followUpDate.setHours(9, 0, 0, 0); // Set to 9 AM for business hours
  
  return followUpDate;
}

// ============================================================================
// A. SEND FIRST MESSAGES
// ============================================================================

/**
 * Find prospects ready to receive first message
 * Criteria:
 * - Status = "READY_TO_SEND"
 * - Channel = "Linkedin"
 * - Has attendee_id (attendeeId or attendeeProviderId)
 * - sentFirstMessage = false
 * - adjustedMessage1 is not null
 * - hasReplied = false
 */
async function findProspectsForFirstMessage(tenantId?: string): Promise<any[]> {
  const whereClause: any = {
    status: 'READY_TO_SEND',
    channel: 'Linkedin',
    sentFirstMessage: false,
    hasReplied: false,
    adjustedMessage1: { not: null },
    // Must have attendee_id for messaging
    OR: [
      { attendeeId: { not: null } },
      { attendeeProviderId: { not: null } },
      { linkedInId: { not: null } },
    ],
  };
  
  if (tenantId) {
    whereClause.tenantId = tenantId;
  }
  
  return prisma.prospect.findMany({
    where: whereClause,
    include: {
      linkedInAccount: true,
      tenant: true,
    },
    orderBy: { messagesGeneratedAt: 'asc' }, // FIFO order
    take: 10, // Process in batches of 10
  });
}

/**
 * Send first message to a prospect
 */
async function sendFirstMessage(prospect: any): Promise<{ success: boolean; error?: string }> {
  const { id, fullName, linkedInUrl, adjustedMessage1, linkedInAccount, tenantId, searchAutomationId } = prospect;
  const attendeeId = prospect.attendeeId || prospect.attendeeProviderId || prospect.linkedInId;
  
  console.log(`[Step 8] 📤 Sending first message to ${fullName || linkedInUrl}`);
  
  if (!adjustedMessage1) {
    return { success: false, error: 'No message content (adjustedMessage1 is null)' };
  }
  
  if (!attendeeId) {
    return { success: false, error: 'No attendee_id found for prospect' };
  }
  
  if (!linkedInAccount?.unipileId) {
    return { success: false, error: 'No active LinkedIn account' };
  }
  
  try {
    // Send message via Unipile
    await linkedinService.sendMessageToConnectedUser({
      tenantId,
      linkedinProfileId: attendeeId,
      message: adjustedMessage1,
    });
    
    // Calculate next follow-up date (2 days from now)
    const nextFollowUpDate = calculateNextFollowUpDate(1);
    
    // Update prospect
    await prisma.prospect.update({
      where: { id },
      data: {
        status: 'MESSAGE_1_SENT' as ProspectStatus,
        sentFirstMessage: true,
        firstMessageSentAt: new Date(),
        lastMessageAt: new Date(),
        messagesSentCount: { increment: 1 },
        totalMessageCount: { increment: 1 },
        nextFollowUpDate,
      },
    });
    
    // Increment daily message count
    if (linkedInAccount?.id) {
      await incrementMessageCount(linkedInAccount.id);
    }

    // Track daily stats for SearchAutomation
    if (searchAutomationId) {
      await updateDailyStats(searchAutomationId, {
        firstMessagesSent: 1,
      });
    }
    
    console.log(`[Step 8] ✅ First message sent to ${fullName}, next follow-up: ${nextFollowUpDate.toISOString()}`);
    
    return { success: true };
  } catch (error: any) {
    console.error(`[Step 8] ❌ Failed to send first message to ${fullName}:`, error.message);
    
    // Don't update status to failed, just log the error
    // The prospect will be retried on next run
    
    return { success: false, error: error.message };
  }
}

// ============================================================================
// B. SEND SECOND MESSAGES (Follow-Ups)
// ============================================================================

/**
 * Find prospects ready to receive second message (follow-up)
 * Criteria:
 * - Status = "MESSAGE_1_SENT"
 * - nextFollowUpDate has passed (2+ days since first message)
 * - sentSecondMessage = false
 * - hasReplied = false (they haven't responded)
 * - adjustedMessage2 is not null
 */
async function findProspectsForSecondMessage(tenantId?: string): Promise<any[]> {
  const now = new Date();
  
  const whereClause: any = {
    status: 'MESSAGE_1_SENT',
    sentSecondMessage: false,
    hasReplied: false,
    adjustedMessage2: { not: null },
    nextFollowUpDate: {
      lte: now, // Follow-up date has passed
    },
    OR: [
      { attendeeId: { not: null } },
      { attendeeProviderId: { not: null } },
      { linkedInId: { not: null } },
    ],
  };
  
  if (tenantId) {
    whereClause.tenantId = tenantId;
  }
  
  return prisma.prospect.findMany({
    where: whereClause,
    include: {
      linkedInAccount: true,
      tenant: true,
    },
    orderBy: { nextFollowUpDate: 'asc' }, // Process oldest follow-ups first
    take: 10,
  });
}

/**
 * Send second message (follow-up) to a prospect
 */
async function sendSecondMessage(prospect: any): Promise<{ success: boolean; error?: string }> {
  const { id, fullName, linkedInUrl, adjustedMessage2, linkedInAccount, tenantId, searchAutomationId } = prospect;
  const attendeeId = prospect.attendeeId || prospect.attendeeProviderId || prospect.linkedInId;
  
  console.log(`[Step 8] 📤 Sending second message (follow-up) to ${fullName || linkedInUrl}`);
  
  if (!adjustedMessage2) {
    return { success: false, error: 'No message content (adjustedMessage2 is null)' };
  }
  
  if (!attendeeId) {
    return { success: false, error: 'No attendee_id found for prospect' };
  }
  
  if (!linkedInAccount?.unipileId) {
    return { success: false, error: 'No active LinkedIn account' };
  }
  
  try {
    // Send message via Unipile
    await linkedinService.sendMessageToConnectedUser({
      tenantId,
      linkedinProfileId: attendeeId,
      message: adjustedMessage2,
    });
    
    // Calculate next follow-up date (7 days from now - 1 week)
    const nextFollowUpDate = calculateNextFollowUpDate(2);
    
    // Update prospect
    await prisma.prospect.update({
      where: { id },
      data: {
        status: 'MESSAGE_2_SENT' as ProspectStatus,
        sentSecondMessage: true,
        secondMessageSentAt: new Date(),
        lastMessageAt: new Date(),
        messagesSentCount: { increment: 1 },
        totalMessageCount: { increment: 1 },
        nextFollowUpDate,
      },
    });
    
    // Increment daily message count
    if (linkedInAccount?.id) {
      await incrementMessageCount(linkedInAccount.id);
    }

    // Track daily stats for SearchAutomation
    if (searchAutomationId) {
      await updateDailyStats(searchAutomationId, {
        secondMessagesSent: 1,
      });
    }
    
    console.log(`[Step 8] ✅ Second message sent to ${fullName}, next follow-up: ${nextFollowUpDate.toISOString()}`);
    
    return { success: true };
  } catch (error: any) {
    console.error(`[Step 8] ❌ Failed to send second message to ${fullName}:`, error.message);
    return { success: false, error: error.message };
  }
}

// ============================================================================
// C. SEND THIRD MESSAGES (Final Follow-Up)
// ============================================================================

/**
 * Find prospects ready to receive third message (final follow-up)
 * Criteria:
 * - Status = "MESSAGE_2_SENT"
 * - nextFollowUpDate has passed (4+ days since second message)
 * - sentThirdMessage = false
 * - hasReplied = false
 * - adjustedMessage3 is not null
 */
async function findProspectsForThirdMessage(tenantId?: string): Promise<any[]> {
  const now = new Date();
  
  const whereClause: any = {
    status: 'MESSAGE_2_SENT',
    sentThirdMessage: false,
    hasReplied: false,
    adjustedMessage3: { not: null },
    nextFollowUpDate: {
      lte: now,
    },
    OR: [
      { attendeeId: { not: null } },
      { attendeeProviderId: { not: null } },
      { linkedInId: { not: null } },
    ],
  };
  
  if (tenantId) {
    whereClause.tenantId = tenantId;
  }
  
  return prisma.prospect.findMany({
    where: whereClause,
    include: {
      linkedInAccount: true,
      tenant: true,
    },
    orderBy: { nextFollowUpDate: 'asc' },
    take: 10,
  });
}

/**
 * Send third message (final follow-up) to a prospect
 */
async function sendThirdMessage(prospect: any): Promise<{ success: boolean; error?: string }> {
  const { id, fullName, linkedInUrl, adjustedMessage3, linkedInAccount, tenantId, searchAutomationId } = prospect;
  const attendeeId = prospect.attendeeId || prospect.attendeeProviderId || prospect.linkedInId;
  
  console.log(`[Step 8] 📤 Sending third message (final follow-up) to ${fullName || linkedInUrl}`);
  
  if (!adjustedMessage3) {
    return { success: false, error: 'No message content (adjustedMessage3 is null)' };
  }
  
  if (!attendeeId) {
    return { success: false, error: 'No attendee_id found for prospect' };
  }
  
  if (!linkedInAccount?.unipileId) {
    return { success: false, error: 'No active LinkedIn account' };
  }
  
  try {
    // Send message via Unipile
    await linkedinService.sendMessageToConnectedUser({
      tenantId,
      linkedinProfileId: attendeeId,
      message: adjustedMessage3,
    });
    
    // Calculate next follow-up date (7 days - LTFU)
    const nextFollowUpDate = calculateNextFollowUpDate(3);
    
    // Update prospect - after third message, move to LTFU or keep as MESSAGE_3_SENT
    await prisma.prospect.update({
      where: { id },
      data: {
        status: 'MESSAGE_3_SENT' as ProspectStatus,
        sentThirdMessage: true,
        thirdMessageSentAt: new Date(),
        lastMessageAt: new Date(),
        messagesSentCount: { increment: 1 },
        totalMessageCount: { increment: 1 },
        nextFollowUpDate, // 7 days for LTFU consideration
      },
    });
    
    // Increment daily message count
    if (linkedInAccount?.id) {
      await incrementMessageCount(linkedInAccount.id);
    }

    // Track daily stats for SearchAutomation
    if (searchAutomationId) {
      await updateDailyStats(searchAutomationId, {
        thirdMessagesSent: 1,
      });
    }
    
    console.log(`[Step 8] ✅ Third (final) message sent to ${fullName}, LTFU in: ${nextFollowUpDate.toISOString()}`);
    
    return { success: true };
  } catch (error: any) {
    console.error(`[Step 8] ❌ Failed to send third message to ${fullName}:`, error.message);
    return { success: false, error: error.message };
  }
}

// ============================================================================
// MAIN PROCESSING LOGIC
// ============================================================================

interface ProcessingResult {
  firstMessages: { sent: number; failed: number };
  secondMessages: { sent: number; failed: number };
  thirdMessages: { sent: number; failed: number };
  totalSent: number;
  totalFailed: number;
  errors: string[];
}

/**
 * Process a batch of messages with proper delays and limit checking
 */
async function processBatch<T>(
  prospects: T[],
  sendFunction: (prospect: T) => Promise<{ success: boolean; error?: string }>,
  getAccountId: (prospect: T) => string | undefined,
  messageType: string
): Promise<{ sent: number; failed: number; errors: string[] }> {
  const result = { sent: 0, failed: 0, errors: [] as string[] };
  
  for (let i = 0; i < prospects.length; i++) {
    const prospect = prospects[i];
    const accountId = getAccountId(prospect);
    
    // Check daily limits before each send
    if (accountId) {
      const limitCheck = await canSendMoreMessages(accountId);
      if (!limitCheck.canSend) {
        console.log(`[Step 8] ${limitCheck.reason} - stopping ${messageType} processing`);
        break;
      }
    }
    
    // Wait 1-3 minutes before sending (except for first message in batch)
    if (i > 0) {
      const humanDelay = getHumanLikeDelay();
      console.log(`[Step 8] Waiting ${Math.round(humanDelay / 1000)}s (${(humanDelay / 60000).toFixed(1)} min) before next message...`);
      await delay(humanDelay);
    }
    
    // Send the message
    const sendResult = await sendFunction(prospect);
    
    if (sendResult.success) {
      result.sent++;
    } else {
      result.failed++;
      if (sendResult.error) {
        result.errors.push(sendResult.error);
      }
    }
  }
  
  return result;
}

/**
 * Main message sending function
 * Processes all message types: first, second, and third
 */
export async function processMessageSending(tenantId?: string): Promise<ProcessingResult> {
  const results: ProcessingResult = {
    firstMessages: { sent: 0, failed: 0 },
    secondMessages: { sent: 0, failed: 0 },
    thirdMessages: { sent: 0, failed: 0 },
    totalSent: 0,
    totalFailed: 0,
    errors: [],
  };
  
  console.log('[Step 8] 📬 Starting message sending process...');
  
  // A. Send First Messages
  console.log('[Step 8] 🔍 Finding prospects for first message...');
  const firstMessageProspects = await findProspectsForFirstMessage(tenantId);
  console.log(`[Step 8] Found ${firstMessageProspects.length} prospects for first message`);
  
  if (firstMessageProspects.length > 0) {
    const firstResult = await processBatch(
      firstMessageProspects,
      sendFirstMessage,
      (p: any) => p.linkedInAccount?.id,
      'first message'
    );
    results.firstMessages = { sent: firstResult.sent, failed: firstResult.failed };
    results.errors.push(...firstResult.errors);
  }
  
  // B. Send Second Messages (Follow-Ups)
  console.log('[Step 8] 🔍 Finding prospects for second message (follow-up)...');
  const secondMessageProspects = await findProspectsForSecondMessage(tenantId);
  console.log(`[Step 8] Found ${secondMessageProspects.length} prospects for second message`);
  
  if (secondMessageProspects.length > 0) {
    const secondResult = await processBatch(
      secondMessageProspects,
      sendSecondMessage,
      (p: any) => p.linkedInAccount?.id,
      'second message'
    );
    results.secondMessages = { sent: secondResult.sent, failed: secondResult.failed };
    results.errors.push(...secondResult.errors);
  }
  
  // C. Send Third Messages (Final Follow-Up)
  console.log('[Step 8] 🔍 Finding prospects for third message (final follow-up)...');
  const thirdMessageProspects = await findProspectsForThirdMessage(tenantId);
  console.log(`[Step 8] Found ${thirdMessageProspects.length} prospects for third message`);
  
  if (thirdMessageProspects.length > 0) {
    const thirdResult = await processBatch(
      thirdMessageProspects,
      sendThirdMessage,
      (p: any) => p.linkedInAccount?.id,
      'third message'
    );
    results.thirdMessages = { sent: thirdResult.sent, failed: thirdResult.failed };
    results.errors.push(...thirdResult.errors);
  }
  
  // Calculate totals
  results.totalSent = results.firstMessages.sent + results.secondMessages.sent + results.thirdMessages.sent;
  results.totalFailed = results.firstMessages.failed + results.secondMessages.failed + results.thirdMessages.failed;
  
  console.log('[Step 8] 📊 Message sending complete:', {
    firstMessages: results.firstMessages,
    secondMessages: results.secondMessages,
    thirdMessages: results.thirdMessages,
    totalSent: results.totalSent,
    totalFailed: results.totalFailed,
  });
  
  return results;
}

/**
 * Main processing loop with self-restart capability
 */
async function processMessageAutomation(): Promise<void> {
  if (isProcessing) {
    console.log('[Step 8] Already processing, skipping...');
    return;
  }
  
  // Check if it's a weekday (Mon-Sat)
  if (!isWeekday()) {
    console.log('[Step 8] Sunday - skipping message automation');
    return;
  }
  
  isProcessing = true;
  console.log('[Step 8] 🚀 Starting message automation processing...');
  
  try {
    const results = await processMessageSending();
    
    // Self-restart: If we sent messages successfully and might have more to process
    if (results.totalSent > 0) {
      console.log(`[Step 8] ✅ Sent ${results.totalSent} messages. Checking for more...`);
      
      // Check if there are more prospects to process
      const [moreFirst, moreSecond, moreThird] = await Promise.all([
        findProspectsForFirstMessage(),
        findProspectsForSecondMessage(),
        findProspectsForThirdMessage(),
      ]);
      
      const totalRemaining = moreFirst.length + moreSecond.length + moreThird.length;
      
      if (totalRemaining > 0) {
        console.log(`[Step 8] Found ${totalRemaining} more prospects to process. Scheduling continuation...`);
        
        // Schedule self-restart after a delay (to allow rate limits to recover)
        setTimeout(async () => {
          isProcessing = false;
          await processMessageAutomation();
        }, 30000); // 30 second delay before processing more
        return;
      }
    }
    
    console.log('[Step 8] ✅ Message automation processing completed');
  } catch (error) {
    console.error('[Step 8] ❌ Message automation processing failed:', error);
  } finally {
    isProcessing = false;
  }
}

/**
 * Start the message sending cron job
 * 
 * Schedule: 9:30 AM, 1:00 PM, 4:30 PM (Mon-Sat)
 * Also runs every 30 minutes for continuous checking
 * 
 * Cron format: minute hour day-of-month month day-of-week
 * Mon-Sat = 1-6
 */
export function startMessageSendingCron() {
  // 9:30 AM (Mon-Sat) - Morning batch
  cron.schedule('30 9 * * 1-6', async () => {
    console.log('[Step 8 Cron] 🌅 9:30 AM trigger - Starting message automation...');
    await processMessageAutomation();
  });
  
  // 1:00 PM (Mon-Sat) - Midday batch
  cron.schedule('0 13 * * 1-6', async () => {
    console.log('[Step 8 Cron] ☀️ 1:00 PM trigger - Starting message automation...');
    await processMessageAutomation();
  });
  
  // 4:30 PM (Mon-Sat) - Afternoon batch
  cron.schedule('30 16 * * 1-6', async () => {
    console.log('[Step 8 Cron] 🌆 4:30 PM trigger - Starting message automation...');
    await processMessageAutomation();
  });
  
  // Also run every 30 minutes for continuous processing (Mon-Sat)
  // This ensures follow-ups are sent as soon as they're due
  cron.schedule('*/30 * * * 1-6', async () => {
    console.log('[Step 8 Cron] ⏰ Periodic check - Starting message automation...');
    await processMessageAutomation();
  });
  
  console.log('✅ Step 8: Message Sending cron job started');
  console.log('   Schedule: 9:30 AM, 1:00 PM, 4:30 PM (Mon-Sat)');
  console.log('   Also runs every 30 minutes (Mon-Sat) for follow-up checking');
}

/**
 * Manually trigger message sending (for API endpoint or testing)
 */
export async function triggerMessageSending(tenantId?: string): Promise<{
  success: boolean;
  message: string;
  data?: ProcessingResult;
}> {
  if (isProcessing) {
    return {
      success: false,
      message: 'Processing already in progress',
    };
  }
  
  try {
    const results = await processMessageSending(tenantId);
    
    return {
      success: true,
      message: `Message sending completed: ${results.totalSent} sent, ${results.totalFailed} failed`,
      data: results,
    };
  } catch (error: any) {
    return {
      success: false,
      message: `Message sending failed: ${error.message}`,
    };
  }
}

// ============================================================================
// HELPER EXPORTS FOR API/UI
// ============================================================================

/**
 * Get statistics for message sending (for dashboard/UI)
 */
export async function getMessageSendingStats(tenantId: string): Promise<{
  readyToSend: number;
  pendingSecondMessage: number;
  pendingThirdMessage: number;
  sentToday: number;
  dailyLimit: number;
}> {
  const now = new Date();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  // Get counts
  const [readyToSend, pendingSecond, pendingThird] = await Promise.all([
    prisma.prospect.count({
      where: {
        tenantId,
        status: 'READY_TO_SEND',
        sentFirstMessage: false,
        hasReplied: false,
        adjustedMessage1: { not: null },
      },
    }),
    prisma.prospect.count({
      where: {
        tenantId,
        status: 'MESSAGE_1_SENT',
        sentSecondMessage: false,
        hasReplied: false,
        adjustedMessage2: { not: null },
        nextFollowUpDate: { lte: now },
      },
    }),
    prisma.prospect.count({
      where: {
        tenantId,
        status: 'MESSAGE_2_SENT',
        sentThirdMessage: false,
        hasReplied: false,
        adjustedMessage3: { not: null },
        nextFollowUpDate: { lte: now },
      },
    }),
  ]);
  
  // Get today's sent count
  const linkedInAccount = await prisma.linkedInAccount.findFirst({
    where: { tenantId, isActive: true },
  });
  
  let sentToday = 0;
  let dailyLimit = 50;
  
  if (linkedInAccount) {
    const usage = await prisma.dailyAccountUsage.findUnique({
      where: {
        linkedInAccountId_date: {
          linkedInAccountId: linkedInAccount.id,
          date: today,
        },
      },
    });
    
    sentToday = usage?.messagesSent || 0;
    
    const accountType = linkedInAccount.accountType || 'BASIC';
    const limits = LINKEDIN_LIMITS[accountType as keyof typeof LINKEDIN_LIMITS] || LINKEDIN_LIMITS.BASIC;
    dailyLimit = limits.dailyMessages;
  }
  
  return {
    readyToSend,
    pendingSecondMessage: pendingSecond,
    pendingThirdMessage: pendingThird,
    sentToday,
    dailyLimit,
  };
}

/**
 * Get detailed list of prospects pending messages
 */
export async function getProspectsPendingMessages(
  tenantId: string,
  messageType: 'first' | 'second' | 'third',
  limit: number = 50
): Promise<any[]> {
  const now = new Date();
  
  let whereClause: any = { tenantId };
  
  switch (messageType) {
    case 'first':
      whereClause = {
        ...whereClause,
        status: 'READY_TO_SEND',
        sentFirstMessage: false,
        hasReplied: false,
        adjustedMessage1: { not: null },
      };
      break;
    case 'second':
      whereClause = {
        ...whereClause,
        status: 'MESSAGE_1_SENT',
        sentSecondMessage: false,
        hasReplied: false,
        adjustedMessage2: { not: null },
        nextFollowUpDate: { lte: now },
      };
      break;
    case 'third':
      whereClause = {
        ...whereClause,
        status: 'MESSAGE_2_SENT',
        sentThirdMessage: false,
        hasReplied: false,
        adjustedMessage3: { not: null },
        nextFollowUpDate: { lte: now },
      };
      break;
  }
  
  return prisma.prospect.findMany({
    where: whereClause,
    select: {
      id: true,
      fullName: true,
      company: true,
      status: true,
      nextFollowUpDate: true,
      firstMessageSentAt: true,
      secondMessageSentAt: true,
      messagesGeneratedAt: true,
    },
    take: limit,
    orderBy: { nextFollowUpDate: 'asc' },
  });
}

