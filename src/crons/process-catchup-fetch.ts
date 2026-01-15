import cron from 'node-cron';
import { prisma, withRetry } from '../db/prisma/client.js';
import { catchupFetchService } from '../modules/linkedin/catchup-fetch.service.js';

/**
 * Catchup Fetch Cron Job
 * 
 * What It Does:
 * 1. Fetches catchup/anniversary data from LinkedIn API (via Unipile)
 * 2. Runs randomly between 12-24 hours after the last run
 * 3. Processes all active LinkedIn accounts
 * 
 * Schedule: Runs every hour, but only executes if 12-24 hours have passed since last run
 */

interface LastRunInfo {
  accountId: string;
  lastRunAt: Date | null;
}

// Store last run times per account
const lastRunMap = new Map<string, Date>();

/**
 * Get random delay between 12-24 hours (in milliseconds)
 */
function getRandomDelay(): number {
  const minHours = 12;
  const maxHours = 24;
  const randomHours = minHours + Math.random() * (maxHours - minHours);
  return randomHours * 60 * 60 * 1000; // Convert to milliseconds
}

/**
 * Check if it's time to run for an account
 */
function shouldRun(accountId: string): boolean {
  const lastRun = lastRunMap.get(accountId);
  
  if (!lastRun) {
    // First run - schedule it randomly between 12-24 hours from now
    const delay = getRandomDelay();
    const nextRun = new Date(Date.now() + delay);
    lastRunMap.set(accountId, nextRun);
    console.log(`[Catchup Cron] First run for account ${accountId}, scheduled for: ${nextRun.toISOString()}`);
    return false;
  }

  // Check if enough time has passed (12-24 hours)
  const now = new Date();
  const timeSinceLastRun = now.getTime() - lastRun.getTime();
  const minDelay = 12 * 60 * 60 * 1000; // 12 hours in milliseconds
  const maxDelay = 24 * 60 * 60 * 1000; // 24 hours in milliseconds

  if (timeSinceLastRun >= minDelay) {
    // It's been at least 12 hours, check if we should run now
    // We want to run randomly between 12-24 hours, so we check if we're within the window
    if (timeSinceLastRun >= maxDelay) {
      // It's been more than 24 hours, definitely run
      return true;
    } else {
      // Between 12-24 hours, use probability to make it random
      // Higher probability as time passes
      const progress = (timeSinceLastRun - minDelay) / (maxDelay - minDelay);
      const probability = 0.1 + (progress * 0.9); // 10% to 100% probability
      return Math.random() < probability;
    }
  }

  return false;
}

/**
 * Process catchup fetch for a single account
 */
async function processAccount(account: any) {
  try {
    console.log(`[Catchup Cron] Processing account: ${account.profileName || account.id}`);

    const anniversaries = await catchupFetchService.fetchCatchup({
      tenantId: account.tenantId,
      accountId: account.id,
    });

    // Update last run time
    const nextRun = new Date(Date.now() + getRandomDelay());
    lastRunMap.set(account.id, nextRun);

    console.log(`[Catchup Cron] ✅ Account ${account.id}: Found ${anniversaries.length} anniversaries. Next run: ${nextRun.toISOString()}`);

    return {
      success: true,
      accountId: account.id,
      count: anniversaries.length,
      nextRun: nextRun.toISOString(),
    };
  } catch (error: any) {
    console.error(`[Catchup Cron] ❌ Error processing account ${account.id}:`, error.message);
    
    // Still update last run to avoid retrying immediately
    const nextRun = new Date(Date.now() + getRandomDelay());
    lastRunMap.set(account.id, nextRun);

    return {
      success: false,
      accountId: account.id,
      error: error.message,
      nextRun: nextRun.toISOString(),
    };
  }
}

/**
 * Process all active LinkedIn accounts
 */
async function processAllAccounts() {
  try {
    // Get all active LinkedIn accounts with retry logic for connection issues
    const accounts = await withRetry(() => prisma.linkedInAccount.findMany({
      where: {
        isActive: true,
        status: 'OK',
      },
      select: {
        id: true,
        tenantId: true,
        profileName: true,
        unipileId: true,
      },
    }));

    if (accounts.length === 0) {
      console.log('[Catchup Cron] No active LinkedIn accounts found');
      return;
    }

    console.log(`[Catchup Cron] Found ${accounts.length} active LinkedIn accounts`);

    // Load last run times from database (optional - for persistence across restarts)
    // For now, we'll use in-memory map which resets on restart
    // This means on restart, each account will get a fresh random schedule

    const results = [];

    for (const account of accounts) {
      // Check if it's time to run for this account
      if (shouldRun(account.id)) {
        const result = await processAccount(account);
        results.push(result);

        // Add delay between accounts to avoid rate limiting
        await delay(2000 + Math.random() * 3000);
      } else {
        const lastRun = lastRunMap.get(account.id);
        const nextRun = lastRun || new Date(Date.now() + getRandomDelay());
        console.log(`[Catchup Cron] ⏭️  Account ${account.id}: Skipping (next run: ${nextRun.toISOString()})`);
      }
    }

    const successful = results.filter((r) => r.success).length;
    const failed = results.filter((r) => !r.success).length;

    console.log(`[Catchup Cron] ✅ Completed: ${successful} successful, ${failed} failed`);
  } catch (error: any) {
    console.error('[Catchup Cron] ❌ Error processing accounts:', error.message);
  }
}

/**
 * Helper: Delay function
 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Start the catchup fetch cron job
 * Runs every hour, but only executes if 12-24 hours have passed since last run
 */
export function startCatchupFetchCron() {
  // Run every hour
  cron.schedule('0 * * * *', async () => {
    console.log('[Catchup Cron] 🚀 Hourly check triggered...');
    await processAllAccounts();
  });

  // Also run on startup to initialize schedules
  console.log('[Catchup Cron] Initializing schedules on startup...');
  processAllAccounts().catch((error) => {
    console.error('[Catchup Cron] Error on startup:', error.message);
  });

  console.log('✅ Catchup fetch cron job started');
  console.log('   Schedule: Every hour (executes randomly between 12-24 hours after last run)');
}

/**
 * Manual trigger for testing
 */
export async function triggerCatchupFetchManually() {
  console.log('[Catchup Cron] 🔧 Manual trigger initiated...');
  await processAllAccounts();
  console.log('[Catchup Cron] 🔧 Manual trigger completed');
}
