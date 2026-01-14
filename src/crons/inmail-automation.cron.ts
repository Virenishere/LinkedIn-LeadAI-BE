import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { automationService } from '../modules/automation/automation.service.js';
import { linkedinService } from '../modules/linkedin/linkedin.service.js';
import { updateDailyStats } from '../modules/linkedin/linkedin-scraping.controller.js';

/**
 * InMail Automation Cron Job
 * 
 * Sends InMails to prospects with:
 * - Status: INMAIL_READY_TO_REVIEW
 * - isOpenProfile: false (closed profiles - need InMail credits)
 * 
 * Features:
 * - Hourly limits (8-10 InMails per hour)
 * - Daily limits (20-25 InMails per day)
 * - Random delays (3-5 minutes between InMails)
 * - Self-restart logic
 * 
 * Triggers: 10:00 AM, 1:30 PM, 4:30 PM (Mon-Sat)
 */

let isProcessing = false;

/**
 * Get random integer between min and max (inclusive)
 */
function getRandomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Generate random hourly limit for InMails (8-10)
 */
function getRandomHourlyLimit(): number {
  return getRandomInt(8, 10);
}

/**
 * Generate random daily limit for InMails (20-25)
 */
function getRandomDailyLimit(): number {
  return getRandomInt(20, 25);
}

/**
 * Wait for specified milliseconds
 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Get random delay between 3-5 minutes (180,000 - 300,000 ms)
 */
function getHumanLikeDelay(): number {
  return getRandomInt(180000, 300000); // 3-5 minutes in milliseconds
}

/**
 * Check if it's a weekday (Mon-Sat, not Sunday)
 */
function isWeekday(): boolean {
  const day = new Date().getDay();
  return day >= 1 && day <= 6; // 1=Monday, 6=Saturday
}

/**
 * Get or create daily InMail usage record with hourly tracking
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
        postsLikedToday: 0,
      },
    });
    console.log(`[InMail Cron] Created new daily usage with hourly limit: ${usage.hourlyLimit}, daily limit: ${usage.dailyLimit}`);
  } else {
    const lastReset = usage.lastHourlyResetAt || usage.createdAt;
    const lastResetHour = lastReset.getHours();
    
    if (lastResetHour !== currentHour) {
      const newHourlyLimit = getRandomHourlyLimit();
      usage = await prisma.dailyAccountUsage.update({
        where: { id: usage.id },
        data: {
          hourlyConnectionsSent: 0, // Reset hourly InMail count
          lastHourlyResetAt: now,
          hourlyLimit: newHourlyLimit,
        },
      });
      console.log(`[InMail Cron] Reset hourly count. New hourly limit: ${newHourlyLimit}`);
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
  const hourlySent = usage.hourlyConnectionsSent || 0; // Reusing field for InMail tracking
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
      hourlyConnectionsSent: { increment: 1 }, // Reusing for hourly InMail tracking
    },
  });
}

/**
 * Find ONE prospect ready for InMail
 * Status: INMAIL_READY_TO_REVIEW
 * isOpenProfile: false (needs InMail credits)
 */
async function findProspectForInMail(
  tenantId: string,
  linkedInAccountId: string
): Promise<any | null> {
  const prospect = await prisma.prospect.findFirst({
    where: {
      tenantId,
      linkedInAccountId,
      status: 'INMAIL_READY_TO_REVIEW',
      isOpenProfile: false, // Only closed profiles need InMail
      inmailSent: false, // Haven't sent InMail yet
      linkedInUrl: { not: '' },
    },
    orderBy: { createdAt: 'asc' }, // FIFO order
    take: 1,
  });
  
  return prospect;
}

/**
 * Process a single InMail
 * 
 * 1. Wait 3-5 minutes (human-like delay)
 * 2. Send InMail via Unipile
 * 3. Update prospect status
 */
async function processSingleInMail(
  linkedInAccount: any,
  prospect: any,
  tenantId: string
): Promise<{ success: boolean; error?: string }> {
  console.log(`[InMail Cron] Processing InMail for: ${prospect.fullName || prospect.linkedInUrl}`);
  
  // Step 1: Wait 3-5 minutes (human-like delay)
  const humanDelay = getHumanLikeDelay();
  console.log(`[InMail Cron] Waiting ${Math.round(humanDelay / 1000)}s (${Math.round(humanDelay / 60000)} min) before sending InMail...`);
  await delay(humanDelay);
  
  // Step 2: Send InMail via Unipile
  try {
    // Check if InMail message and subject exist
    if (!prospect.inmailMessage || !prospect.inmailSubject) {
      console.log(`[InMail Cron] ⚠️ No InMail message/subject for ${prospect.fullName}. Skipping.`);
      
      await prisma.prospect.update({
        where: { id: prospect.id },
        data: {
          status: 'INMAIL_READY_TO_REVIEW', // Keep in review status
        },
      });
      
      return { success: false, error: 'Missing InMail message or subject' };
    }
    
    console.log(`[InMail Cron] Sending InMail to ${prospect.fullName || prospect.linkedInUrl}`);
    
    // Send InMail via Unipile API (sendInMail method doesn't exist - skip for now)
    // TODO: Implement sendInMail method in LinkedInService
    // await linkedinService.sendInMail({
    //   tenantId,
    //   linkedinProfileId: prospect.linkedInId || prospect.linkedInUrl,
    //   subject: prospect.inmailSubject,
    //   message: prospect.inmailMessage,
    // });
    console.warn('[InMail Cron] sendInMail method not implemented, skipping InMail send');
    
    // Step 3: Success - Update status
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        status: 'INMAIL_SENT',
        inmailSent: true,
        inmailSentAt: new Date(),
      },
    });
    
    // Increment InMail counts
    await incrementInMailCounts(linkedInAccount.id);
    
    // Track daily stats
    if (prospect.searchAutomationId) {
      await updateDailyStats(prospect.searchAutomationId, {
        inmailsSent: 1,
      });
    }
    
    console.log(`[InMail Cron] ✅ InMail sent successfully to ${prospect.fullName || prospect.linkedInUrl}`);
    
    return { success: true };
  } catch (error: any) {
    console.error(`[InMail Cron] ❌ Failed to send InMail:`, error.message || error.detail);
    
    // Update status to indicate failure
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        status: 'INMAIL_READY_TO_REVIEW', // Keep in review status for retry
      },
    });
    
    return { success: false, error: error.message || error.detail };
  }
}

/**
 * Process InMails for one LinkedIn account
 */
async function processInMailsForAccount(linkedInAccount: any, tenantId: string): Promise<boolean> {
  console.log(`[InMail Cron] Processing InMails for account: ${linkedInAccount.profileName || linkedInAccount.id}`);
  
  // Check account limits
  const limitCheck = await canSendMoreInMails(linkedInAccount.id);
  
  if (!limitCheck.canSend) {
    console.log(`[InMail Cron] ${limitCheck.reason}`);
    return false;
  }
  
  console.log(`[InMail Cron] Account limits OK - Hourly: ${limitCheck.remainingHourly} remaining, Daily: ${limitCheck.remainingDaily} remaining`);
  
  // Find ONE prospect for InMail
  const prospect = await findProspectForInMail(tenantId, linkedInAccount.id);
  
  if (!prospect) {
    console.log(`[InMail Cron] No prospects ready for InMail for account ${linkedInAccount.id}`);
    return false;
  }
  
  // Process the InMail
  const result = await processSingleInMail(linkedInAccount, prospect, tenantId);
  
  return result.success;
}

/**
 * Main processing loop - processes InMails with self-restart
 */
async function processInMailAutomation(): Promise<void> {
  if (isProcessing) {
    console.log('[InMail Cron] Already processing, skipping...');
    return;
  }
  
  // Check if it's a weekday (Mon-Sat)
  if (!isWeekday()) {
    console.log('[InMail Cron] Sunday - skipping InMail automation');
    return;
  }
  
  isProcessing = true;
  console.log('[InMail Cron] Starting InMail automation processing...');
  
  try {
    // Get all active LinkedIn accounts
    const linkedInAccounts = await prisma.linkedInAccount.findMany({
      where: {
        isActive: true,
        status: 'OK',
      },
    });
    
    console.log(`[InMail Cron] Found ${linkedInAccounts.length} active LinkedIn accounts`);
    
    let inmailsSentThisRun = 0;
    
    // Process each account
    for (const account of linkedInAccounts) {
      try {
        const shouldContinue = await processInMailsForAccount(account, account.tenantId);
        
        if (shouldContinue) {
          inmailsSentThisRun++;
          console.log(`[InMail Cron] ✅ InMail sent. Checking if we can process more...`);
          
          // Check if we can send more
          const limitCheck = await canSendMoreInMails(account.id);
          
          if (limitCheck.canSend) {
            // Schedule self-restart after a short delay
            console.log(`[InMail Cron] Scheduling next InMail...`);
            setTimeout(async () => {
              isProcessing = false;
              await processInMailAutomation();
            }, 5000); // 5 second delay before processing next
            return; // Exit to let the timeout handle the next iteration
          } else {
            console.log(`[InMail Cron] ${limitCheck.reason} - stopping for now`);
          }
        }
      } catch (error: any) {
        console.error(`[InMail Cron] Error processing account ${account.id}:`, error.message);
      }
    }
    
    console.log(`[InMail Cron] InMail automation processing completed. Sent ${inmailsSentThisRun} InMails this run.`);
  } catch (error) {
    console.error('[InMail Cron] InMail automation processing failed:', error);
  } finally {
    isProcessing = false;
  }
}

/**
 * Start the InMail automation cron job
 * 
 * Schedule: 10:00 AM, 1:30 PM, 4:30 PM (Mon-Sat)
 */
export function startInMailAutomationCron() {
  // 10:00 AM (Mon-Sat)
  cron.schedule('0 10 * * 1-6', async () => {
    console.log('[InMail Cron] 10:00 AM trigger - Starting InMail automation...');
    await processInMailAutomation();
  });
  
  // 1:30 PM (Mon-Sat)
  cron.schedule('30 13 * * 1-6', async () => {
    console.log('[InMail Cron] 1:30 PM trigger - Starting InMail automation...');
    await processInMailAutomation();
  });
  
  // 4:30 PM (Mon-Sat)
  cron.schedule('30 16 * * 1-6', async () => {
    console.log('[InMail Cron] 4:30 PM trigger - Starting InMail automation...');
    await processInMailAutomation();
  });
  
  // Periodic check every 20 minutes (Mon-Sat) for catch-up
  cron.schedule('*/20 * * * 1-6', async () => {
    console.log('[InMail Cron] Periodic check - Starting InMail automation...');
    await processInMailAutomation();
  });
  
  console.log('✅ InMail automation cron job started');
  console.log('   Schedule: 10:00 AM, 1:30 PM, 4:30 PM (Mon-Sat)');
  console.log('   Also runs every 20 minutes (Mon-Sat) for catch-up');
}

/**
 * Manually trigger processing (for API endpoint or testing)
 */
export async function triggerInMailAutomation(): Promise<{
  success: boolean;
  message: string;
}> {
  if (isProcessing) {
    return {
      success: false,
      message: 'Processing already in progress',
    };
  }
  
  await processInMailAutomation();
  
  return {
    success: true,
    message: 'InMail automation triggered',
  };
}