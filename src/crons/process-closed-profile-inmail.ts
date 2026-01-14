import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { inmailService } from '../modules/inmail/inmail.service.js';
import { updateDailyStats } from '../modules/linkedin/linkedin-scraping.controller.js';

/**
 * Step 9D: Closed Profile InMail Sending Cron
 *
 * What It Does:
 * Sends InMails to CLOSED profile prospects (isOpenProfile = false) who need
 * PAID InMail credits. This is different from Step 9B which handles FREE InMails
 * for Open Profiles.
 *
 * Key Decision Logic:
 * - isOpenProfile = false → Need PAID InMail credits
 * - Status = "INMAIL_READY_TO_REVIEW" → InMail content generated and ready
 * - These prospects couldn't be reached via connection request
 *
 * Features:
 * - Hourly limits (8-10 InMails per hour) - more conservative than Open Profiles
 * - Daily limits (20-25 InMails per day) - conserve paid credits
 * - Random delays (3-5 minutes between sends) - human-like behavior
 * - Self-restart logic - continues until limits reached
 *
 * Schedule: 10:00 AM, 1:30 PM, 4:30 PM (Mon-Sat)
 */

let isProcessing = false;

function getRandomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function getRandomHourlyLimit(): number {
  return getRandomInt(8, 10); // Conservative for paid credits
}

function getRandomDailyLimit(): number {
  return getRandomInt(20, 25); // Conservative for paid credits
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getHumanLikeDelay(): number {
  return getRandomInt(180000, 300000); // 3-5 minutes
}

function isWeekday(): boolean {
  const day = new Date().getDay();
  return day >= 1 && day <= 6; // Mon-Sat
}

/**
 * Get or create daily InMail usage with hourly tracking
 */
async function getOrCreateDailyInMailUsage(linkedInAccountId: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const now = new Date();
  const currentHour = now.getHours();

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
        inMailsSent: 0,
        hourlyConnectionsSent: 0, // Reusing for InMail hourly tracking
        lastHourlyResetAt: now,
        hourlyLimit: getRandomHourlyLimit(),
        dailyLimit: getRandomDailyLimit(),
        connectionsSent: 0,
        messagesSent: 0,
        postsLikedToday: 0,
      },
    });
    console.log(
      `[Closed InMail] Created daily usage - hourly: ${usage.hourlyLimit}, daily: ${usage.dailyLimit}`,
    );
  } else {
    const lastReset = usage.lastHourlyResetAt || usage.createdAt;
    const lastResetHour = lastReset.getHours();

    if (lastResetHour !== currentHour) {
      const newHourlyLimit = getRandomHourlyLimit();
      usage = await prisma.dailyAccountUsage.update({
        where: { id: usage.id },
        data: {
          hourlyConnectionsSent: 0,
          lastHourlyResetAt: now,
          hourlyLimit: newHourlyLimit,
        },
      });
      console.log(`[Closed InMail] Reset hourly count. New limit: ${newHourlyLimit}`);
    }
  }

  return usage;
}

/**
 * Check if we can send more InMails (hourly + daily limits)
 */
async function canSendMoreInMails(linkedInAccountId: string): Promise<{
  canSend: boolean;
  reason?: string;
  remainingHourly: number;
  remainingDaily: number;
}> {
  const usage = await getOrCreateDailyInMailUsage(linkedInAccountId);

  const hourlyLimit = usage.hourlyLimit || 10;
  const dailyLimit = usage.dailyLimit || 25;
  const hourlySent = usage.hourlyConnectionsSent || 0;
  const dailySent = usage.inMailsSent || 0;

  const remainingHourly = Math.max(0, hourlyLimit - hourlySent);
  const remainingDaily = Math.max(0, dailyLimit - dailySent);

  if (remainingDaily <= 0) {
    return {
      canSend: false,
      reason: `Daily InMail limit reached (${dailySent}/${dailyLimit})`,
      remainingHourly,
      remainingDaily: 0,
    };
  }

  if (remainingHourly <= 0) {
    return {
      canSend: false,
      reason: `Hourly InMail limit reached (${hourlySent}/${hourlyLimit}). Will reset next hour.`,
      remainingHourly: 0,
      remainingDaily,
    };
  }

  return {
    canSend: true,
    remainingHourly,
    remainingDaily,
  };
}

/**
 * Increment InMail counts (both hourly and daily)
 */
async function incrementInMailCounts(linkedInAccountId: string): Promise<void> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  await prisma.dailyAccountUsage.update({
    where: {
      linkedInAccountId_date: {
        linkedInAccountId,
        date: today,
      },
    },
    data: {
      inMailsSent: { increment: 1 },
      hourlyConnectionsSent: { increment: 1 },
    },
  });
}

/**
 * Find ONE prospect ready for Closed Profile InMail
 * - Status: INMAIL_READY_TO_REVIEW
 * - isOpenProfile: false (needs paid credits)
 * - Has inmailSubject and inmailMessage
 * - Not sent yet (inmailSent = false)
 */
async function findProspectForClosedInMail(
  tenantId: string,
  linkedInAccountId: string,
): Promise<any | null> {
  const prospect = await prisma.prospect.findFirst({
    where: {
      tenantId,
      linkedInAccountId,
      status: 'INMAIL_READY_TO_REVIEW',
      isOpenProfile: false, // CLOSED profiles only
      inmailSent: false,
      inmailSubject: { not: null },
      inmailMessage: { not: null },
      linkedInUrl: { not: '' },
    },
    orderBy: { inmailGeneratedAt: 'asc' }, // Oldest first (FIFO)
    take: 1,
  });

  return prospect;
}

/**
 * Process a single Closed Profile InMail
 */
async function processSingleClosedInMail(
  linkedInAccount: any,
  prospect: any,
  tenantId: string,
): Promise<{ success: boolean; error?: string }> {
  console.log(
    `[Closed InMail] Processing InMail for: ${prospect.fullName || prospect.linkedInUrl}`,
  );

  // Step 1: Human-like delay (3-5 minutes)
  const humanDelay = getHumanLikeDelay();
  console.log(`[Closed InMail] Waiting ${Math.round(humanDelay / 60000)} min before sending...`);
  await delay(humanDelay);

  // Step 2: Validate InMail content exists
  if (!prospect.inmailMessage || !prospect.inmailSubject) {
    console.log(`[Closed InMail] ⚠️ No InMail content for ${prospect.fullName}. Skipping.`);
    return { success: false, error: 'Missing InMail message or subject' };
  }

  // Step 3: Send InMail via service
  try {
    console.log(
      `[Closed InMail] 📤 Sending InMail to ${prospect.fullName || prospect.linkedInUrl}`,
    );

    const result = await inmailService.sendInmail(prospect.id, tenantId);

    if (!result.success) {
      console.error(`[Closed InMail] ❌ Failed:`, result.error);
      return { success: false, error: result.error };
    }

    // Step 4: Success - Update counts
    await incrementInMailCounts(linkedInAccount.id);

    // Track daily stats
    if (prospect.searchAutomationId) {
      await updateDailyStats(prospect.searchAutomationId, {
        inmailsSent: 1,
      });
    }

    console.log(`[Closed InMail] ✅ InMail sent successfully to ${prospect.fullName}`);

    return { success: true };
  } catch (error: any) {
    console.error(`[Closed InMail] ❌ Error:`, error.message);
    return { success: false, error: error.message || error.detail };
  }
}

/**
 * Process Closed Profile InMails for one LinkedIn account
 */
async function processClosedInMailsForAccount(
  linkedInAccount: any,
  tenantId: string,
): Promise<boolean> {
  console.log(
    `[Closed InMail] Processing account: ${linkedInAccount.profileName || linkedInAccount.id}`,
  );

  // Check limits
  const limitCheck = await canSendMoreInMails(linkedInAccount.id);

  if (!limitCheck.canSend) {
    console.log(`[Closed InMail] ${limitCheck.reason}`);
    return false;
  }

  console.log(
    `[Closed InMail] Limits OK - Hourly: ${limitCheck.remainingHourly}, Daily: ${limitCheck.remainingDaily}`,
  );

  // Find ONE prospect
  const prospect = await findProspectForClosedInMail(tenantId, linkedInAccount.id);

  if (!prospect) {
    console.log(`[Closed InMail] No prospects ready for account ${linkedInAccount.id}`);
    return false;
  }

  // Process the InMail
  const result = await processSingleClosedInMail(linkedInAccount, prospect, tenantId);

  return result.success;
}

/**
 * Main processing loop with self-restart
 */
async function processClosedProfileInMails(): Promise<void> {
  if (isProcessing) {
    console.log('[Closed InMail] Already processing, skipping...');
    return;
  }

  if (!isWeekday()) {
    console.log('[Closed InMail] Sunday - skipping');
    return;
  }

  isProcessing = true;
  console.log('[Closed InMail] 🚀 Starting Closed Profile InMail processing...');

  try {
    // Get all active LinkedIn accounts
    const linkedInAccounts = await prisma.linkedInAccount.findMany({
      where: {
        isActive: true,
        status: 'OK',
      },
    });

    console.log(`[Closed InMail] Found ${linkedInAccounts.length} active accounts`);

    let inmailsSentThisRun = 0;

    // Process each account
    for (const account of linkedInAccounts) {
      try {
        const shouldContinue = await processClosedInMailsForAccount(account, account.tenantId);

        if (shouldContinue) {
          inmailsSentThisRun++;
          console.log(`[Closed InMail] ✅ InMail sent. Checking if we can process more...`);

          // Check if we can send more
          const limitCheck = await canSendMoreInMails(account.id);

          if (limitCheck.canSend) {
            // Self-restart after short delay
            console.log(`[Closed InMail] Scheduling next InMail...`);
            setTimeout(async () => {
              isProcessing = false;
              await processClosedProfileInMails();
            }, 5000); // 5 second delay
            return;
          } else {
            console.log(`[Closed InMail] ${limitCheck.reason} - stopping`);
          }
        }
      } catch (error: any) {
        console.error(`[Closed InMail] Error processing account ${account.id}:`, error.message);
      }
    }

    console.log(`[Closed InMail] ✅ Processing complete. Sent ${inmailsSentThisRun} InMails.`);
  } catch (error) {
    console.error('[Closed InMail] ❌ Processing failed:', error);
  } finally {
    isProcessing = false;
  }
}

/**
 * Start the Closed Profile InMail cron
 * Schedule: 10:00 AM, 1:30 PM, 4:30 PM (Mon-Sat)
 */
export function startClosedProfileInmailCron() {
  // 10:00 AM (Mon-Sat)
  cron.schedule('0 10 * * 1-6', async () => {
    console.log('[Closed InMail] 10:00 AM trigger - Starting...');
    await processClosedProfileInMails();
  });

  // 1:30 PM (Mon-Sat)
  cron.schedule('30 13 * * 1-6', async () => {
    console.log('[Closed InMail] 1:30 PM trigger - Starting...');
    await processClosedProfileInMails();
  });

  // 4:30 PM (Mon-Sat)
  cron.schedule('30 16 * * 1-6', async () => {
    console.log('[Closed InMail] 4:30 PM trigger - Starting...');
    await processClosedProfileInMails();
  });

  // Periodic check every 20 minutes (Mon-Sat)
  cron.schedule('*/20 * * * 1-6', async () => {
    console.log('[Closed InMail] Periodic check - Starting...');
    await processClosedProfileInMails();
  });

  console.log('✅ Step 9D: Closed Profile InMail cron started');
  console.log('   Target: Closed Profiles (isOpenProfile = false) using PAID credits');
  console.log('   Schedule: 10:00 AM, 1:30 PM, 4:30 PM (Mon-Sat)');
  console.log('   Catch-up: Every 20 minutes (Mon-Sat)');
}

/**
 * Manual trigger (for API endpoint or testing)
 */
export async function triggerClosedProfileInmail(): Promise<{
  success: boolean;
  message: string;
}> {
  if (isProcessing) {
    return {
      success: false,
      message: 'Processing already in progress',
    };
  }

  await processClosedProfileInMails();

  return {
    success: true,
    message: 'Closed Profile InMail automation triggered',
  };
}

/**
 * Get stats for closed profile InMails
 */
export async function getClosedProfileInmailStats(tenantId: string): Promise<{
  readyToSend: number;
  sent: number;
  replied: number;
}> {
  const [readyToSend, sent, replied] = await Promise.all([
    prisma.prospect.count({
      where: {
        tenantId,
        status: 'INMAIL_READY_TO_REVIEW',
        isOpenProfile: false, // Closed profiles only
        inmailSent: false,
        inmailSubject: { not: null },
        inmailMessage: { not: null },
      },
    }),
    prisma.prospect.count({
      where: {
        tenantId,
        isOpenProfile: false,
        inmailSent: true,
      },
    }),
    prisma.prospect.count({
      where: {
        tenantId,
        isOpenProfile: false,
        inmailSent: true,
        hasReplied: true,
      },
    }),
  ]);

  return {
    readyToSend,
    sent,
    replied,
  };
}
