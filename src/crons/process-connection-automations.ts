import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { automationService } from '../modules/automation/automation.service.js';
import { linkedinService } from '../modules/linkedin/linkedin.service.js';
import { postEngagementService } from '../modules/linkedin/post-engagement.service.js';
import { connectionService } from '../modules/connections/connection.service.js';

/**
 * Step 4: Sending Connection Requests - The "Introducer"
 * 
 * This cron job handles automated LinkedIn connection requests with:
 * - Hourly limits (13-15 per hour)
 * - Daily limits (30-35 per day max)
 * - Random delays (2-3 minutes between requests)
 * - Post liking (top 2 posts after sending request)
 * - Self-restart logic (processes next person after each request)
 * 
 * Triggers:
 * - 9:00 AM (Mon-Sat)
 * - 12:30 PM (Mon-Sat)  
 * - 3:58 PM (Mon-Sat)
 */

// Flag to track if processing is currently running (for self-restart)
let isProcessing = false;

/**
 * Get random integer between min and max (inclusive)
 */
function getRandomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Generate random hourly limit (13-15)
 */
function getRandomHourlyLimit(): number {
  return getRandomInt(13, 15);
}

/**
 * Generate random daily limit (30-35)
 */
function getRandomDailyLimit(): number {
  return getRandomInt(30, 35);
}

/**
 * Wait for specified milliseconds
 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Get random delay between 2-3 minutes (120,000 - 180,000 ms)
 */
function getHumanLikeDelay(): number {
  return getRandomInt(120000, 180000); // 2-3 minutes in milliseconds
}

/**
 * Shuffle array to randomize order (Fisher-Yates algorithm)
 */
function shuffleArray<T>(array: T[]): T[] {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

/**
 * Check if it's a weekday (Mon-Sat, not Sunday)
 */
function isWeekday(): boolean {
  const day = new Date().getDay();
  return day >= 1 && day <= 6; // 1=Monday, 6=Saturday
}

/**
 * Get or create daily usage record with hourly tracking
 */
async function getOrCreateDailyUsage(linkedInAccountId: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  const now = new Date();
  const currentHour = now.getHours();
  
  // Get existing usage or create new one
  let usage = await prisma.dailyAccountUsage.findUnique({
    where: {
      linkedInAccountId_date: {
        linkedInAccountId,
        date: today,
      },
    },
  });
  
  if (!usage) {
    // Create new daily usage with random limits
    usage = await prisma.dailyAccountUsage.create({
      data: {
        linkedInAccountId,
        date: today,
        connectionsSent: 0,
        hourlyConnectionsSent: 0,
        lastHourlyResetAt: now,
        hourlyLimit: getRandomHourlyLimit(),
        dailyLimit: getRandomDailyLimit(),
        postsLikedToday: 0,
      },
    });
    console.log(`[Cron] Created new daily usage with hourly limit: ${usage.hourlyLimit}, daily limit: ${usage.dailyLimit}`);
  } else {
    // Check if we need to reset hourly count
    const lastReset = usage.lastHourlyResetAt || usage.createdAt;
    const lastResetHour = lastReset.getHours();
    
    if (lastResetHour !== currentHour) {
      // New hour - reset hourly count and set new random hourly limit
      const newHourlyLimit = getRandomHourlyLimit();
      usage = await prisma.dailyAccountUsage.update({
        where: { id: usage.id },
        data: {
          hourlyConnectionsSent: 0,
          lastHourlyResetAt: now,
          hourlyLimit: newHourlyLimit,
        },
      });
      console.log(`[Cron] Reset hourly count. New hourly limit: ${newHourlyLimit}`);
    }
  }
  
  return usage;
}

/**
 * Check if we can send more connection requests (hourly + daily limits)
 */
async function canSendMoreRequests(linkedInAccountId: string): Promise<{
  canSend: boolean;
  reason?: string;
  remainingHourly: number;
  remainingDaily: number;
}> {
  const usage = await getOrCreateDailyUsage(linkedInAccountId);
  
  const hourlyLimit = usage.hourlyLimit || 15;
  const dailyLimit = usage.dailyLimit || 35;
  const hourlySent = usage.hourlyConnectionsSent || 0;
  const dailySent = usage.connectionsSent || 0;
  
  const remainingHourly = Math.max(0, hourlyLimit - hourlySent);
  const remainingDaily = Math.max(0, dailyLimit - dailySent);
  
  if (remainingDaily <= 0) {
    return {
      canSend: false,
      reason: `Daily limit reached (${dailySent}/${dailyLimit})`,
      remainingHourly,
      remainingDaily: 0,
    };
  }
  
  if (remainingHourly <= 0) {
    return {
      canSend: false,
      reason: `Hourly limit reached (${hourlySent}/${hourlyLimit}). Will reset next hour.`,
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
 * Increment connection counts (both hourly and daily)
 */
async function incrementConnectionCounts(linkedInAccountId: string): Promise<void> {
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
      connectionsSent: { increment: 1 },
      hourlyConnectionsSent: { increment: 1 },
    },
  });
}

/**
 * Find ONE prospect in the queue for connection request (Step 4B)
 */
async function findProspectInQueue(tenantId: string, linkedInAccountId: string): Promise<any | null> {
  // Look for prospects with REQUEST_IN_QUEUE status first
  let prospect = await prisma.prospect.findFirst({
    where: {
      tenantId,
      linkedInAccountId,
      status: 'REQUEST_IN_QUEUE',
      linkedInUrl: { not: '' },
    },
    orderBy: { createdAt: 'asc' }, // FIFO order
    take: 1,
  });
  
  // If no REQUEST_IN_QUEUE prospects, look for IN_PIPELINE or SCRAPED (legacy)
  if (!prospect) {
    prospect = await prisma.prospect.findFirst({
      where: {
        tenantId,
        OR: [
          { linkedInAccountId, status: 'IN_PIPELINE' },
          { linkedInAccountId, status: 'SCRAPED' },
          { linkedInAccountId, status: 'ENRICHED' },
        ],
        linkedInUrl: { not: '' },
        connectionSentAt: null, // Never sent a connection request
      },
      orderBy: { createdAt: 'asc' },
      take: 1,
    });
  }
  
  return prospect;
}

/**
 * Process a single connection request (Step 4C + 4D)
 * 
 * 1. Wait 2-3 minutes (human-like delay)
 * 2. Send connection request via Unipile
 * 3. Handle response (update status)
 * 4. Like their recent posts
 */
async function processSingleConnectionRequest(
  automation: any,
  prospect: any
): Promise<{ success: boolean; error?: string }> {
  const linkedInAccount = automation.linkedInAccount;
  
  console.log(`[Cron] Processing connection request for: ${prospect.fullName || prospect.linkedInUrl}`);
  
  // Step 5: Wait 2-3 minutes (human-like delay)
  const humanDelay = getHumanLikeDelay();
  console.log(`[Cron] Waiting ${Math.round(humanDelay / 1000)}s (${Math.round(humanDelay / 60000)} min) before sending request...`);
  await delay(humanDelay);
  
  // Step 6: Call Unipile API to send connection request
  try {
    const invitationMessage = automation.invitationMessage?.trim() || undefined;
    
    console.log(`[Cron] Sending invitation to ${prospect.fullName || prospect.linkedInUrl}${invitationMessage ? ' with message' : ''}`);
    
    // Send invitation via Unipile
    await linkedinService.sendInvitation({
      tenantId: automation.tenantId,
      linkedinProfileId: prospect.linkedInId || prospect.linkedInUrl,
      message: invitationMessage,
    });
    
    // Step 7: Success - Update status to CONNECTION_PENDING
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        status: 'CONNECTION_PENDING',
        connectionSentAt: new Date(),
      },
    });
    
    // Increment connection counts
    await incrementConnectionCounts(automation.linkedInAccountId);
    
    // Update automation stats
    await automationService.updateAutomationStats(automation.id, {
      sentRequests: 1,
      pendingRequests: 1,
    });
    
    console.log(`[Cron] ✅ Connection request sent successfully to ${prospect.fullName || prospect.linkedInUrl}`);
    
    // Step 8-10: Like their recent posts (increases acceptance rate)
    console.log(`[Cron] Now engaging with their posts...`);
    
    const profileId = prospect.linkedInId || prospect.linkedInUrl;
    const likeResult = await postEngagementService.likeProspectPosts(
      linkedInAccount.unipileId,
      profileId,
      automation.linkedInAccountId
    );
    
    if (likeResult.postsLiked > 0) {
      console.log(`[Cron] ✅ Liked ${likeResult.postsLiked} posts for ${prospect.fullName || prospect.linkedInUrl}`);
    } else {
      console.log(`[Cron] No posts liked for ${prospect.fullName || prospect.linkedInUrl}: ${likeResult.error || 'No posts found'}`);
    }
    
    return { success: true };
  } catch (error: any) {
    // Check if already connected
    const isAlreadyConnected =
      error.detail?.includes('already connected') ||
      error.message?.includes('already connected') ||
      error.type === 'errors/already_connected';
    
    if (isAlreadyConnected) {
      console.log(`[Cron] ✅ Already connected with ${prospect.fullName || prospect.linkedInUrl}`);
      
      await prisma.prospect.update({
        where: { id: prospect.id },
        data: {
          status: 'CONNECTED',
          connectionAcceptedAt: new Date(),
          connectionSentAt: prospect.connectionSentAt || new Date(),
        },
      });
      
      await automationService.updateAutomationStats(automation.id, {
        acceptedRequests: 1,
      });
      
      return { success: true };
    }
    
    // Step 7: Failure - Update status to CONNECTION_REQUEST_FAILED
    console.error(`[Cron] ❌ Failed to send connection request:`, error.message || error.detail);
    
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        status: 'CONNECTION_REQUEST_FAILED',
      },
    });
    
    return { success: false, error: error.message || error.detail };
  }
}

/**
 * Process one automation - finds ONE prospect and sends ONE request
 * Then triggers self-restart to process next person
 */
async function processAutomation(automation: any): Promise<boolean> {
  console.log(`[Cron] Processing automation ${automation.id}`);
  
  // Check if automation is within date range
  const now = new Date();
  if (now < automation.startDate || now > automation.endDate) {
    if (now > automation.endDate) {
      await automationService.updateAutomation(automation.id, automation.tenantId, {
        status: 'COMPLETED',
      });
      console.log(`[Cron] Automation ${automation.id} completed (end date reached)`);
    }
    return false;
  }
  
  // A. Check limits (Step 4A)
  const limitCheck = await canSendMoreRequests(automation.linkedInAccountId);
  
  if (!limitCheck.canSend) {
    console.log(`[Cron] ${limitCheck.reason}`);
    return false;
  }
  
  console.log(`[Cron] Limits OK - Hourly: ${limitCheck.remainingHourly} remaining, Daily: ${limitCheck.remainingDaily} remaining`);
  
  // B. Find ONE person in queue (Step 4B)
  const prospect = await findProspectInQueue(automation.tenantId, automation.linkedInAccountId);
  
  if (!prospect) {
    console.log(`[Cron] No prospects in queue for automation ${automation.id}`);
    return false;
  }
  
  // C + D: Process the connection request (send + like posts)
  const result = await processSingleConnectionRequest(automation, prospect);
  
  return result.success;
}

/**
 * Trigger Step 5 sync after connection requests are sent
 * This updates the status of accepted connections
 */
async function triggerConnectionSync(automations: any[]): Promise<void> {
  console.log('[Step 5] 🔄 Triggering connection sync after automation processing...');
  
  // Get unique LinkedIn account IDs from automations
  const processedAccounts = new Set<string>();
  
  for (const automation of automations) {
    const accountId = automation.linkedInAccountId;
    const tenantId = automation.tenantId;
    
    // Skip if already processed this account
    if (processedAccounts.has(accountId)) continue;
    processedAccounts.add(accountId);
    
    try {
      console.log(`[Step 5] Syncing connections for account: ${automation.linkedInAccount?.profileName || accountId}`);
      const result = await connectionService.syncAcceptedConnections(tenantId, accountId);
      
      if (result.updatedProspects > 0) {
        console.log(`[Step 5] ✅ Updated ${result.updatedProspects} accepted connections`);
      } else {
        console.log(`[Step 5] ✅ No new accepted connections found`);
      }
    } catch (error: any) {
      console.error(`[Step 5] ❌ Sync failed for account ${accountId}:`, error.message);
    }
  }
}

/**
 * Main processing loop - processes one request at a time with self-restart
 * This implements the "self-calling" workflow from Step 4
 */
async function processConnectionAutomations(): Promise<void> {
  if (isProcessing) {
    console.log('[Cron] Already processing, skipping...');
    return;
  }
  
  // Check if it's a weekday (Mon-Sat)
  if (!isWeekday()) {
    console.log('[Cron] Sunday - skipping connection automation');
    return;
  }
  
  isProcessing = true;
  console.log('[Cron] Starting connection automation processing...');
  
  try {
    // Get all running automations
    const automations = await prisma.connectionAutomation.findMany({
      where: { status: 'RUNNING' },
      include: {
        linkedInAccount: true,
        tenant: true,
      },
    });
    
    console.log(`[Cron] Found ${automations.length} running automations`);
    
    // Track if any requests were sent (for triggering sync)
    let requestsSentThisRun = 0;
    
    // Process automations one by one
    for (const automation of automations) {
      try {
        // Process ONE connection request
        const shouldContinue = await processAutomation(automation);
        
        // Step 11: Self-restart - if we successfully sent a request, continue processing
        if (shouldContinue) {
          requestsSentThisRun++;
          console.log(`[Cron] ✅ Request sent. Checking if we can process more...`);
          
          // Check if we can send more (limits not reached)
          const limitCheck = await canSendMoreRequests(automation.linkedInAccountId);
          
          if (limitCheck.canSend) {
            // Schedule self-restart after a short delay
            console.log(`[Cron] Scheduling next request...`);
            setTimeout(async () => {
              isProcessing = false;
              await processConnectionAutomations();
            }, 5000); // 5 second delay before processing next
            return; // Exit to let the timeout handle the next iteration
          } else {
            console.log(`[Cron] ${limitCheck.reason} - stopping for now`);
            
            // Step 5: Trigger sync when limits are reached (end of batch)
            if (requestsSentThisRun > 0) {
              await triggerConnectionSync(automations);
            }
          }
        }
      } catch (error: any) {
        console.error(`[Cron] Error processing automation ${automation.id}:`, error.message);
      }
    }
    
    // Step 5: Trigger sync at end of processing run if requests were sent
    if (requestsSentThisRun > 0) {
      await triggerConnectionSync(automations);
    }
    
    console.log('[Cron] Connection automation processing completed');
  } catch (error) {
    console.error('[Cron] Connection automation processing failed:', error);
  } finally {
    isProcessing = false;
  }
}

/**
 * Start the connection automation cron job
 * 
 * Schedule: 9:00 AM, 12:30 PM, 3:58 PM (Mon-Sat)
 * 
 * Cron format: minute hour day-of-month month day-of-week
 * Mon-Sat = 1-6
 */
export function startConnectionAutomationCron() {
  // 9:00 AM (Mon-Sat)
  cron.schedule('0 9 * * 1-6', async () => {
    console.log('[Cron] 9:00 AM trigger - Starting connection automation...');
    await processConnectionAutomations();
  });
  
  // 12:30 PM (Mon-Sat)
  cron.schedule('30 12 * * 1-6', async () => {
    console.log('[Cron] 12:30 PM trigger - Starting connection automation...');
    await processConnectionAutomations();
  });
  
  // 3:58 PM (Mon-Sat)
  cron.schedule('58 15 * * 1-6', async () => {
    console.log('[Cron] 3:58 PM trigger - Starting connection automation...');
    await processConnectionAutomations();
  });
  
  // Also run every 15 minutes for testing/catch-up (Mon-Sat only)
  // This ensures prospects get processed even if exact times are missed
  cron.schedule('*/15 * * * 1-6', async () => {
    console.log('[Cron] Periodic check - Starting connection automation...');
    await processConnectionAutomations();
  });
  
  console.log('✅ Connection automation cron job started');
  console.log('   Schedule: 9:00 AM, 12:30 PM, 3:58 PM (Mon-Sat)');
  console.log('   Also runs every 15 minutes (Mon-Sat) for catch-up');
}

/**
 * Manually trigger processing (for API endpoint or testing)
 */
export async function triggerConnectionAutomation(): Promise<{
  success: boolean;
  message: string;
}> {
  if (isProcessing) {
    return {
      success: false,
      message: 'Processing already in progress',
    };
  }
  
  await processConnectionAutomations();
  
  return {
    success: true,
    message: 'Connection automation triggered',
  };
}
