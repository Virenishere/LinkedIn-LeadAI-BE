import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { inmailService } from '../modules/inmail/inmail.service.js';
import { unipileConfig } from '../config/unipile.js';

/**
 * Step 9: InMail Sending Cron Job
 * 
 * What It Does (In Plain English):
 * This cron job finds InMails that are approved and ready to send, then
 * sends them via the Unipile API. It includes random delays between sends
 * to appear more human-like.
 * 
 * How It Works:
 * B. Send InMails
 *    1. Find Ready InMails - Searches for:
 *       - Status = "READY_TO_SEND_INMAIL"
 *       - Has InMail Subject and Message
 *       - inmailSent = false
 * 
 *    2. For Each Person:
 *       a. Wait Random Time (30-90 seconds between sends)
 *       b. Call Unipile API: POST /api/v1/users/inmail
 *          {
 *            "account_id": "[your-account]",
 *            "provider_id": "[their-id]",
 *            "subject": "[InMail Subject]",
 *            "text": "[InMail Message]"
 *          }
 *       c. Update Prospect:
 *          - Status → "INMAIL_SENT"
 *          - inmailSent → true
 *          - inmailSentAt → now
 *          - nextFollowUpDate → 7 days from now
 * 
 * Schedule:
 * - Runs every 2 hours during business hours (9 AM - 6 PM)
 * - Can also be triggered manually
 */

// Configuration
const BATCH_SIZE = 5; // Process up to 5 InMails per run (conservative to avoid rate limits)
const MIN_DELAY_MS = 30000; // 30 seconds minimum between sends
const MAX_DELAY_MS = 90000; // 90 seconds maximum between sends
const DAILY_INMAIL_LIMIT = 25; // Conservative daily InMail limit

// Track if already running to prevent overlapping executions
let isProcessing = false;

/**
 * Start the InMail Sending cron job
 * Schedule: Every 2 hours during business hours (9 AM, 11 AM, 1 PM, 3 PM, 5 PM)
 */
export function startInmailSendingCron() {
  // Run at 9 AM, 11 AM, 1 PM, 3 PM, 5 PM (every 2 hours during business hours)
  cron.schedule('0 9,11,13,15,17 * * *', async () => {
    console.log('[Step 9 InMail Send] 📤 Starting InMail sending run...');
    await runInmailSending();
  });

  console.log('✅ Step 9: InMail Sending cron job started');
  console.log('   Schedule: 9 AM, 11 AM, 1 PM, 3 PM, 5 PM daily');
}

/**
 * Main InMail sending function
 */
export async function runInmailSending(): Promise<{
  processed: number;
  sent: number;
  failed: number;
  skipped: number;
  errors: string[];
}> {
  const results = {
    processed: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    errors: [] as string[],
  };

  // Prevent concurrent runs
  if (isProcessing) {
    console.log('[Step 9 InMail Send] ⚠️ Already processing, skipping this run');
    return results;
  }

  isProcessing = true;

  try {
    // Check if Unipile is available
    if (!unipileConfig.enabled) {
      console.error('[Step 9 InMail Send] ❌ Unipile not configured.');
      results.errors.push('Unipile not configured');
      isProcessing = false;
      return results;
    }

    // Get all tenants with InMails ready to send
    const tenantsWithInmails = await prisma.tenant.findMany({
      where: {
        prospects: {
          some: {
            status: 'READY_TO_SEND_INMAIL',
            inmailSubject: { not: null },
            inmailMessage: { not: null },
            inmailSent: false,
          },
        },
      },
      select: { id: true, name: true },
    });

    if (tenantsWithInmails.length === 0) {
      console.log('[Step 9 InMail Send] ✅ No InMails ready to send');
      isProcessing = false;
      return results;
    }

    console.log(`[Step 9 InMail Send] 📋 Found ${tenantsWithInmails.length} tenants with InMails to send`);

    // Process each tenant
    for (const tenant of tenantsWithInmails) {
      console.log(`[Step 9 InMail Send] Processing tenant: ${tenant.name}`);

      // Check daily limit for this tenant's LinkedIn accounts
      const linkedInAccount = await prisma.linkedInAccount.findFirst({
        where: {
          tenantId: tenant.id,
          isActive: true,
          status: 'OK',
        },
      });

      if (!linkedInAccount) {
        console.log(`[Step 9 InMail Send] No active LinkedIn account for tenant ${tenant.name}, skipping`);
        continue;
      }

      // Check today's InMail usage
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const dailyUsage = await prisma.dailyAccountUsage.findUnique({
        where: {
          linkedInAccountId_date: {
            linkedInAccountId: linkedInAccount.id,
            date: today,
          },
        },
      });

      const inmailsSentToday = dailyUsage?.inMailsSent || 0;
      const remainingToday = DAILY_INMAIL_LIMIT - inmailsSentToday;

      if (remainingToday <= 0) {
        console.log(`[Step 9 InMail Send] Daily limit reached for ${tenant.name} (${inmailsSentToday}/${DAILY_INMAIL_LIMIT})`);
        results.skipped++;
        continue;
      }

      // Find prospects ready to send InMail
      const prospects = await prisma.prospect.findMany({
        where: {
          tenantId: tenant.id,
          status: 'READY_TO_SEND_INMAIL',
          inmailSubject: { not: null },
          inmailMessage: { not: null },
          inmailSent: false,
        },
        select: {
          id: true,
          fullName: true,
          tenantId: true,
        },
        take: Math.min(BATCH_SIZE, remainingToday),
        orderBy: { inmailGeneratedAt: 'asc' }, // Send oldest first
      });

      if (prospects.length === 0) {
        continue;
      }

      console.log(`[Step 9 InMail Send] Found ${prospects.length} InMails to send for tenant ${tenant.name}`);

      // Send each InMail with random delays
      for (let i = 0; i < prospects.length; i++) {
        const prospect = prospects[i];
        results.processed++;

        try {
          // Random delay between sends (except for first one)
          if (i > 0) {
            const delayMs = getRandomDelay(MIN_DELAY_MS, MAX_DELAY_MS);
            console.log(`[Step 9 InMail Send] ⏳ Waiting ${Math.round(delayMs / 1000)}s before next send...`);
            await delay(delayMs);
          }

          console.log(`[Step 9 InMail Send] 📤 Sending InMail to ${prospect.fullName}...`);

          const result = await inmailService.sendInmail(prospect.id, prospect.tenantId);

          if (result.success) {
            console.log(`[Step 9 InMail Send] ✅ InMail sent to ${prospect.fullName}`);
            results.sent++;
          } else {
            console.error(`[Step 9 InMail Send] ❌ Failed to send to ${prospect.fullName}: ${result.error}`);
            results.failed++;
            results.errors.push(`${prospect.fullName}: ${result.error}`);
          }
        } catch (error: any) {
          console.error(`[Step 9 InMail Send] ❌ Error sending to ${prospect.fullName}:`, error.message);
          results.failed++;
          results.errors.push(`${prospect.fullName}: ${error.message}`);
        }
      }
    }

    // Log summary
    console.log(`[Step 9 InMail Send] 📊 InMail sending complete:`, {
      processed: results.processed,
      sent: results.sent,
      failed: results.failed,
      skipped: results.skipped,
    });

    return results;
  } catch (error: any) {
    console.error('[Step 9 InMail Send] ❌ Job failed:', error.message);
    results.errors.push(`Job failed: ${error.message}`);
    return results;
  } finally {
    isProcessing = false;
  }
}

/**
 * Send a single InMail (for API endpoint)
 */
export async function sendSingleInmail(
  prospectId: string,
  tenantId: string
): Promise<{
  success: boolean;
  message: string;
  messageId?: string;
}> {
  try {
    console.log('[sendSingleInmail] Starting InMail send process...');
    console.log('[sendSingleInmail] Prospect ID:', prospectId);
    console.log('[sendSingleInmail] Tenant ID:', tenantId);
    
    const result = await inmailService.sendInmail(prospectId, tenantId);
    console.log('[sendSingleInmail] inmailService.sendInmail result:', result);

    if (result.success) {
      console.log('[sendSingleInmail] ✅ InMail sent successfully');
      return {
        success: true,
        message: 'InMail sent successfully',
        messageId: result.messageId,
      };
    } else {
      console.error('[sendSingleInmail] ❌ InMail send failed:', result.error);
      return {
        success: false,
        message: result.error || 'Failed to send InMail',
      };
    }
  } catch (error: any) {
    console.error('[sendSingleInmail] ❌ Exception during InMail send:', error.message);
    console.error('[sendSingleInmail] Error stack:', error.stack);
    return {
      success: false,
      message: `Error: ${error.message}`,
    };
  }
}

/**
 * Manual trigger function for API endpoint
 */
export async function triggerInmailSending(): Promise<{
  success: boolean;
  message: string;
  results?: {
    processed: number;
    sent: number;
    failed: number;
    skipped: number;
    errors: string[];
  };
}> {
  try {
    console.log('[Step 9 InMail Send] 🚀 Manual InMail sending triggered');
    const results = await runInmailSending();

    return {
      success: true,
      message: `InMail sending complete: ${results.sent} sent, ${results.failed} failed, ${results.skipped} skipped`,
      results,
    };
  } catch (error: any) {
    return {
      success: false,
      message: `InMail sending failed: ${error.message}`,
    };
  }
}

/**
 * Get random delay between min and max
 */
function getRandomDelay(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Helper delay function
 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

