import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { LINKEDIN_LIMITS, AccountType } from '../config/linkedin-limits.js';

/**
 * Step 10: Assigning Daily Flows - The "Flow Manager"
 * 
 * What It Does (In Plain English):
 * This is like a traffic controller that decides how many connection requests 
 * and how many messages to process each day. It assigns people to different 
 * "buckets" so the system doesn't try to do everything at once.
 * 
 * How It Works:
 * 1. Set Daily Limits - Defines how many of each action per day:
 *    - Connection requests: 10-15
 *    - Messages: 15-20
 *    - InMails: 5-10
 * 
 * 2. Categorize People:
 *    - Get "In Pipeline" people (need connection requests)
 *    - Get "Accepted" people (need messages)
 *    - Get "Open Profile" people (need InMails)
 * 
 * 3. Assign to Queues:
 *    - Take X people from "In the pipeline" → Move to "Request In the Queue"
 *    - Take Y people from "Accepted" → Trigger message creation
 *    - Take Z people from "Open Profile" → Trigger InMail creation
 * 
 * 4. Update Status Batch:
 *    - Connection queue people → "REQUEST_IN_QUEUE"
 *    - Message people → Stay "ACCEPTED_REQUEST" (until messages created)
 *    - InMail people → "INMAIL_READY_TO_REVIEW" OR "READY_TO_SEND_INMAIL"
 * 
 * Why This Matters:
 * Without this flow, the system would try to:
 * - Send 100 connection requests at once (LinkedIn would ban you)
 * - Create 50 messages simultaneously (waste API credits)
 * - Process everyone at midnight (looks like a bot)
 * This flow spreads the work throughout the day naturally.
 * 
 * Schedule:
 * - Runs daily at 7:00 AM (before other crons start processing)
 */

// Configuration - Default daily limits (can be overridden per account type)
const DEFAULT_LIMITS = {
  connectionRequests: { min: 10, max: 15 },
  messages: { min: 15, max: 20 },
  inMails: { min: 5, max: 10 },
};

// Track if already running
let isProcessing = false;

/**
 * Get random integer between min and max (inclusive)
 */
function getRandomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Get daily limits based on account type with randomization
 */
function getDailyLimits(accountType: AccountType | string = 'BASIC'): {
  connectionLimit: number;
  messageLimit: number;
  inmailLimit: number;
} {
  // Get base limits from account type
  const baseLimits = LINKEDIN_LIMITS[accountType as AccountType] || LINKEDIN_LIMITS.BASIC;
  
  // Apply randomization within safe range (don't exceed account limits)
  return {
    connectionLimit: Math.min(
      getRandomInt(DEFAULT_LIMITS.connectionRequests.min, DEFAULT_LIMITS.connectionRequests.max),
      baseLimits.dailyConnectionRequests
    ),
    messageLimit: Math.min(
      getRandomInt(DEFAULT_LIMITS.messages.min, DEFAULT_LIMITS.messages.max),
      baseLimits.dailyMessages
    ),
    inmailLimit: Math.min(
      getRandomInt(DEFAULT_LIMITS.inMails.min, DEFAULT_LIMITS.inMails.max),
      baseLimits.dailyInMails
    ),
  };
}

/**
 * Check if today is a weekday (Mon-Sat)
 */
function isWeekday(): boolean {
  const day = new Date().getDay();
  return day >= 1 && day <= 6; // 1=Monday, 6=Saturday
}

/**
 * Assign daily flow for a single LinkedIn account
 */
async function assignFlowForAccount(linkedInAccount: {
  id: string;
  tenantId: string;
  accountType: string | null;
  profileName: string | null;
}): Promise<{
  accountId: string;
  profileName: string | null;
  limits: { connectionLimit: number; messageLimit: number; inmailLimit: number };
  assigned: { connections: number; messages: number; inmails: number };
  available: { inPipeline: number; accepted: number; openProfile: number };
}> {
  const { id: accountId, tenantId, accountType, profileName } = linkedInAccount;
  
  // 1. Set daily limits with randomization
  const limits = getDailyLimits(accountType || 'BASIC');
  
  console.log(`[Step 10] 📊 Account ${profileName || accountId}: Limits set - ` +
    `Connections: ${limits.connectionLimit}, Messages: ${limits.messageLimit}, InMails: ${limits.inmailLimit}`);
  
  // 2. Count available prospects in each category
  const [inPipelineCount, acceptedCount, openProfileCount] = await Promise.all([
    // IN_PIPELINE prospects (need connection requests)
    prisma.prospect.count({
      where: {
        tenantId,
        linkedInAccountId: accountId,
        status: 'IN_PIPELINE',
        linkedInUrl: { not: '' },
        connectionSentAt: null,
        isOpenProfile: false, // Not open profile (those go to InMail flow)
      },
    }),
    // ACCEPTED_REQUEST prospects (need message generation)
    prisma.prospect.count({
      where: {
        tenantId,
        linkedInAccountId: accountId,
        status: 'ACCEPTED_REQUEST',
        hasReplied: false,
        profileSummary: { not: null }, // Must have profile analysis first
        adjustedMessage1: null, // No messages generated yet
      },
    }),
    // OPEN_PROFILE prospects (need InMail generation)
    // Note: inmailSubject field check removed - Prisma client needs regeneration
    prisma.prospect.count({
      where: {
        tenantId,
        linkedInAccountId: accountId,
        status: 'OPEN_PROFILE',
        isOpenProfile: true,
        profileSummary: { not: null }, // Must have profile analysis
      },
    }),
  ]);
  
  console.log(`[Step 10] 📋 Account ${profileName || accountId}: Available - ` +
    `In Pipeline: ${inPipelineCount}, Accepted: ${acceptedCount}, Open Profile: ${openProfileCount}`);
  
  // 3. Assign prospects to queues (respecting limits)
  const toAssignConnections = Math.min(limits.connectionLimit, inPipelineCount);
  const toAssignMessages = Math.min(limits.messageLimit, acceptedCount);
  const toAssignInmails = Math.min(limits.inmailLimit, openProfileCount);
  
  // 4A. Move IN_PIPELINE → REQUEST_IN_QUEUE (for connection requests)
  let assignedConnections = 0;
  if (toAssignConnections > 0) {
    // Get IDs of prospects to move (Prisma doesn't support LIMIT in updateMany)
    const prospectsToQueue = await prisma.prospect.findMany({
      where: {
        tenantId,
        linkedInAccountId: accountId,
        status: 'IN_PIPELINE',
        linkedInUrl: { not: '' },
        connectionSentAt: null,
        isOpenProfile: false,
      },
      select: { id: true },
      take: toAssignConnections,
      orderBy: { createdAt: 'asc' }, // FIFO - oldest first
    });
    
    if (prospectsToQueue.length > 0) {
      const result = await prisma.prospect.updateMany({
        where: {
          id: { in: prospectsToQueue.map(p => p.id) },
        },
        data: {
          status: 'REQUEST_IN_QUEUE',
        },
      });
      assignedConnections = result.count;
      console.log(`[Step 10] ✅ Moved ${assignedConnections} prospects to REQUEST_IN_QUEUE`);
    }
  }
  
  // 4B. For messages: prospects stay at ACCEPTED_REQUEST
  // The message generation cron will pick them up
  // We just log how many are ready for processing
  let assignedMessages = toAssignMessages;
  if (assignedMessages > 0) {
    console.log(`[Step 10] ✅ ${assignedMessages} prospects ready for message generation (ACCEPTED_REQUEST)`);
  }
  
  // 4C. For InMails: prospects stay at OPEN_PROFILE
  // The InMail generation cron will pick them up
  // We just log how many are ready for processing
  let assignedInmails = toAssignInmails;
  if (assignedInmails > 0) {
    console.log(`[Step 10] ✅ ${assignedInmails} prospects ready for InMail generation (OPEN_PROFILE)`);
  }
  
  // 5. Update/Create daily usage record with today's limits
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  await prisma.dailyAccountUsage.upsert({
    where: {
      linkedInAccountId_date: {
        linkedInAccountId: accountId,
        date: today,
      },
    },
    create: {
      linkedInAccountId: accountId,
      date: today,
      connectionsSent: 0,
      inMailsSent: 0,
      messagesSent: 0,
      hourlyConnectionsSent: 0,
      lastHourlyResetAt: new Date(),
      hourlyLimit: getRandomInt(13, 15),
      dailyLimit: limits.connectionLimit,
      postsLikedToday: 0,
    },
    update: {
      dailyLimit: limits.connectionLimit,
      hourlyLimit: getRandomInt(13, 15),
    },
  });
  
  return {
    accountId,
    profileName,
    limits,
    assigned: {
      connections: assignedConnections,
      messages: assignedMessages,
      inmails: assignedInmails,
    },
    available: {
      inPipeline: inPipelineCount,
      accepted: acceptedCount,
      openProfile: openProfileCount,
    },
  };
}

/**
 * Main daily flow assignment function
 */
export async function assignDailyFlows(): Promise<{
  success: boolean;
  accountsProcessed: number;
  totalAssigned: { connections: number; messages: number; inmails: number };
  details: Array<{
    accountId: string;
    profileName: string | null;
    assigned: { connections: number; messages: number; inmails: number };
  }>;
  errors: string[];
}> {
  const results = {
    success: true,
    accountsProcessed: 0,
    totalAssigned: { connections: 0, messages: 0, inmails: 0 },
    details: [] as Array<{
      accountId: string;
      profileName: string | null;
      assigned: { connections: number; messages: number; inmails: number };
    }>,
    errors: [] as string[],
  };
  
  // Prevent concurrent runs
  if (isProcessing) {
    console.log('[Step 10] ⚠️ Already processing, skipping this run');
    return { ...results, success: false, errors: ['Already processing'] };
  }
  
  isProcessing = true;
  
  try {
    console.log('[Step 10] 🚀 Starting daily flow assignment...');
    console.log(`[Step 10] 📅 Date: ${new Date().toISOString()}`);
    
    // Check if it's a weekday
    if (!isWeekday()) {
      console.log('[Step 10] ⏸️ Sunday - skipping flow assignment (no outreach on Sundays)');
      isProcessing = false;
      return { ...results, errors: ['Sunday - skipped'] };
    }
    
    // Get all active LinkedIn accounts
    const linkedInAccounts = await prisma.linkedInAccount.findMany({
      where: {
        isActive: true,
        status: 'OK',
      },
      select: {
        id: true,
        tenantId: true,
        accountType: true,
        profileName: true,
      },
    });
    
    if (linkedInAccounts.length === 0) {
      console.log('[Step 10] ⚠️ No active LinkedIn accounts found');
      isProcessing = false;
      return { ...results, errors: ['No active accounts'] };
    }
    
    console.log(`[Step 10] 📋 Found ${linkedInAccounts.length} active LinkedIn accounts`);
    
    // Process each account
    for (const account of linkedInAccounts) {
      try {
        const accountResult = await assignFlowForAccount(account);
        
        results.accountsProcessed++;
        results.totalAssigned.connections += accountResult.assigned.connections;
        results.totalAssigned.messages += accountResult.assigned.messages;
        results.totalAssigned.inmails += accountResult.assigned.inmails;
        
        results.details.push({
          accountId: accountResult.accountId,
          profileName: accountResult.profileName,
          assigned: accountResult.assigned,
        });
        
      } catch (error: any) {
        console.error(`[Step 10] ❌ Error processing account ${account.id}:`, error.message);
        results.errors.push(`${account.profileName || account.id}: ${error.message}`);
      }
    }
    
    // Log summary
    console.log('[Step 10] ═══════════════════════════════════════════════════');
    console.log('[Step 10] 📊 DAILY FLOW ASSIGNMENT SUMMARY');
    console.log('[Step 10] ═══════════════════════════════════════════════════');
    console.log(`[Step 10] Accounts Processed: ${results.accountsProcessed}`);
    console.log(`[Step 10] Total Connections Queued: ${results.totalAssigned.connections}`);
    console.log(`[Step 10] Total Messages Ready: ${results.totalAssigned.messages}`);
    console.log(`[Step 10] Total InMails Ready: ${results.totalAssigned.inmails}`);
    if (results.errors.length > 0) {
      console.log(`[Step 10] Errors: ${results.errors.length}`);
    }
    console.log('[Step 10] ═══════════════════════════════════════════════════');
    
    // Log to audit for tracking
    await logFlowAssignment(results);
    
    return results;
    
  } catch (error: any) {
    console.error('[Step 10] ❌ Daily flow assignment failed:', error.message);
    results.success = false;
    results.errors.push(`Job failed: ${error.message}`);
    return results;
  } finally {
    isProcessing = false;
  }
}

/**
 * Log flow assignment to audit log for tracking
 */
async function logFlowAssignment(results: {
  accountsProcessed: number;
  totalAssigned: { connections: number; messages: number; inmails: number };
  details: Array<any>;
  errors: string[];
}): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        action: 'DAILY_FLOW_ASSIGNMENT',
        resource: 'Step10',
        metadata: {
          date: new Date().toISOString().split('T')[0],
          accountsProcessed: results.accountsProcessed,
          totalAssigned: results.totalAssigned,
          details: results.details,
          errors: results.errors,
        },
      },
    });
  } catch (error: any) {
    console.error('[Step 10] Failed to log audit:', error.message);
  }
}

/**
 * Get today's flow assignment status (for dashboard/API)
 */
export async function getTodayFlowStatus(tenantId?: string): Promise<{
  date: string;
  accounts: Array<{
    accountId: string;
    profileName: string | null;
    dailyLimit: number;
    connectionsSent: number;
    messagesSent: number;
    inmailsSent: number;
    queued: { connections: number; messages: number; inmails: number };
  }>;
  totals: {
    queued: { connections: number; messages: number; inmails: number };
    sent: { connections: number; messages: number; inmails: number };
  };
}> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const dateStr = today.toISOString().split('T')[0];
  
  // Get all LinkedIn accounts (optionally filtered by tenant)
  const whereClause = tenantId ? { tenantId, isActive: true } : { isActive: true };
  
  const accounts = await prisma.linkedInAccount.findMany({
    where: whereClause,
    select: {
      id: true,
      tenantId: true,
      profileName: true,
    },
  });
  
  const accountStatuses = await Promise.all(
    accounts.map(async (account) => {
      // Get daily usage
      const usage = await prisma.dailyAccountUsage.findUnique({
        where: {
          linkedInAccountId_date: {
            linkedInAccountId: account.id,
            date: today,
          },
        },
      });
      
      // Count queued prospects
      const [queuedConnections, queuedMessages, queuedInmails] = await Promise.all([
        prisma.prospect.count({
          where: {
            linkedInAccountId: account.id,
            status: 'REQUEST_IN_QUEUE',
          },
        }),
        prisma.prospect.count({
          where: {
            linkedInAccountId: account.id,
            status: 'ACCEPTED_REQUEST',
            hasReplied: false,
            profileSummary: { not: null },
            adjustedMessage1: null,
          },
        }),
        // Note: inmailSubject field check removed - Prisma client needs regeneration
        prisma.prospect.count({
          where: {
            linkedInAccountId: account.id,
            status: 'OPEN_PROFILE',
            isOpenProfile: true,
            profileSummary: { not: null },
          },
        }),
      ]);
      
      return {
        accountId: account.id,
        profileName: account.profileName,
        dailyLimit: usage?.dailyLimit || 0,
        connectionsSent: usage?.connectionsSent || 0,
        messagesSent: usage?.messagesSent || 0,
        inmailsSent: usage?.inMailsSent || 0,
        queued: {
          connections: queuedConnections,
          messages: queuedMessages,
          inmails: queuedInmails,
        },
      };
    })
  );
  
  // Calculate totals
  const totals = accountStatuses.reduce(
    (acc, account) => ({
      queued: {
        connections: acc.queued.connections + account.queued.connections,
        messages: acc.queued.messages + account.queued.messages,
        inmails: acc.queued.inmails + account.queued.inmails,
      },
      sent: {
        connections: acc.sent.connections + account.connectionsSent,
        messages: acc.sent.messages + account.messagesSent,
        inmails: acc.sent.inmails + account.inmailsSent,
      },
    }),
    {
      queued: { connections: 0, messages: 0, inmails: 0 },
      sent: { connections: 0, messages: 0, inmails: 0 },
    }
  );
  
  return {
    date: dateStr,
    accounts: accountStatuses,
    totals,
  };
}

/**
 * Get flow assignment history (for analytics)
 */
export async function getFlowAssignmentHistory(
  days: number = 7,
  tenantId?: string
): Promise<Array<{
  date: string;
  assigned: { connections: number; messages: number; inmails: number };
  sent: { connections: number; messages: number; inmails: number };
}>> {
  const history: Array<{
    date: string;
    assigned: { connections: number; messages: number; inmails: number };
    sent: { connections: number; messages: number; inmails: number };
  }> = [];
  
  // Get audit logs for flow assignments
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);
  
  const auditLogs = await prisma.auditLog.findMany({
    where: {
      action: 'DAILY_FLOW_ASSIGNMENT',
      createdAt: { gte: startDate },
      ...(tenantId ? { tenantId } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: days,
  });
  
  for (const log of auditLogs) {
    const metadata = log.metadata as any;
    if (metadata?.totalAssigned) {
      history.push({
        date: metadata.date || log.createdAt.toISOString().split('T')[0],
        assigned: metadata.totalAssigned,
        sent: { connections: 0, messages: 0, inmails: 0 }, // Would need to calculate from usage
      });
    }
  }
  
  return history;
}

/**
 * Start the daily flow assignment cron job
 * Schedule: 7:00 AM daily (before other crons start)
 */
export function startDailyFlowAssignmentCron() {
  // Run at 7:00 AM daily (Mon-Sat)
  cron.schedule('0 7 * * 1-6', async () => {
    console.log('[Step 10 Cron] 🌅 7:00 AM trigger - Starting daily flow assignment...');
    await assignDailyFlows();
  });
  
  console.log('✅ Step 10: Daily Flow Assignment cron job started');
  console.log('   Schedule: 7:00 AM daily (Mon-Sat)');
}

/**
 * Manually trigger flow assignment (for API endpoint or testing)
 */
export async function triggerFlowAssignment(): Promise<{
  success: boolean;
  message: string;
  data?: {
    accountsProcessed: number;
    totalAssigned: { connections: number; messages: number; inmails: number };
  };
}> {
  try {
    console.log('[Step 10] 🚀 Manual flow assignment triggered');
    const results = await assignDailyFlows();
    
    return {
      success: results.success,
      message: results.success 
        ? `Flow assignment complete: ${results.totalAssigned.connections} connections queued, ` +
          `${results.totalAssigned.messages} messages ready, ${results.totalAssigned.inmails} InMails ready`
        : `Flow assignment failed: ${results.errors.join(', ')}`,
      data: {
        accountsProcessed: results.accountsProcessed,
        totalAssigned: results.totalAssigned,
      },
    };
  } catch (error: any) {
    return {
      success: false,
      message: `Flow assignment failed: ${error.message}`,
    };
  }
}

