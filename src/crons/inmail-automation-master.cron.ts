import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { inmailWorkflowService } from '../services/inmail-workflow.service.js';
import { unipileConfig } from '../config/unipile.js';

/**
 * MASTER INMAIL AUTOMATION CRON
 * 
 * This is the comprehensive InMail automation system that handles:
 * 
 * 1. Profile Detection: Identify Open vs Closed profiles
 * 2. Open Profile InMails: Send immediately (free InMail)
 * 3. Closed Profile Connections: Send connection requests first
 * 4. 7-Day Follow-up: Send InMail if connection not accepted after 7 days
 * 5. Rejection InMails: Send InMail even if connection rejected
 * 6. InMail Follow-ups: Send follow-up InMail after 7 days if no reply
 * 7. Daily Limits: Enforce max 10 InMails per account per day
 * 
 * Schedule: Runs every 2 hours during business hours
 */

// Configuration
const BATCH_SIZE = 5; // Process 5 prospects per run
const MIN_DELAY_MS = 30000; // 30 seconds between actions
const MAX_DELAY_MS = 120000; // 2 minutes between actions

// Track if already running
let isProcessing = false;

/**
 * Start the Master InMail Automation cron
 */
export function startInmailAutomationMasterCron() {
  // Run every 2 hours during business hours (9 AM - 7 PM)
  cron.schedule('0 9,11,13,15,17,19 * * *', async () => {
    console.log('[InMail Master] 🚀 Starting InMail automation cycle...');
    await runInmailAutomationCycle();
  });

  console.log('✅ Master InMail Automation cron started');
  console.log('   Schedule: Every 2 hours (9 AM, 11 AM, 1 PM, 3 PM, 5 PM, 7 PM)');
  console.log('   Features: Profile detection, connections, InMails, follow-ups');
}

/**
 * Main automation cycle
 */
export async function runInmailAutomationCycle(): Promise<{
  profilesDetected: number;
  openProfileInmails: number;
  connectionsSent: number;
  followUpInmails: number;
  rejectionInmails: number;
  inmailFollowUps: number;
  errors: string[];
}> {
  const results = {
    profilesDetected: 0,
    openProfileInmails: 0,
    connectionsSent: 0,
    followUpInmails: 0,
    rejectionInmails: 0,
    inmailFollowUps: 0,
    errors: [] as string[],
  };

  if (isProcessing) {
    console.log('[InMail Master] ⚠️ Already processing, skipping this run');
    return results;
  }

  isProcessing = true;

  try {
    if (!unipileConfig.enabled) {
      console.error('[InMail Master] ❌ Unipile not configured');
      results.errors.push('Unipile not configured');
      return results;
    }

    // Get all active tenants
    const tenants = await prisma.tenant.findMany({
      where: {
        subscriptionStatus: { in: ['ACTIVE', 'TRIALING'] },
        linkedInAccounts: {
          some: {
            isActive: true,
            status: 'OK',
          },
        },
      },
      select: { id: true, name: true },
    });

    console.log(`[InMail Master] Found ${tenants.length} active tenants`);

    for (const tenant of tenants) {
      console.log(`\n[InMail Master] Processing tenant: ${tenant.name}`);

      try {
        // STEP 1: Profile Detection
        await processProfileDetection(tenant.id, results);

        // STEP 2: Open Profile InMails (immediate)
        await processOpenProfileInMails(tenant.id, results);

        // STEP 3: Closed Profile Connections
        await processClosedProfileConnections(tenant.id, results);

        // STEP 4: 7-Day Follow-up InMails (connection pending)
        await process7DayFollowUpInMails(tenant.id, results);

        // STEP 5: Rejection InMails
        await processRejectionInMails(tenant.id, results);

        // STEP 6: InMail Follow-ups (no reply after 7 days)
        await processInMailFollowUps(tenant.id, results);

      } catch (tenantError: any) {
        console.error(`[InMail Master] Error processing tenant ${tenant.name}:`, tenantError.message);
        results.errors.push(`${tenant.name}: ${tenantError.message}`);
      }
    }

    // Log summary
    console.log('\n[InMail Master] 📊 Automation cycle complete:');
    console.log(`  Profiles detected: ${results.profilesDetected}`);
    console.log(`  Open profile InMails: ${results.openProfileInmails}`);
    console.log(`  Connections sent: ${results.connectionsSent}`);
    console.log(`  7-day follow-up InMails: ${results.followUpInmails}`);
    console.log(`  Rejection InMails: ${results.rejectionInmails}`);
    console.log(`  InMail follow-ups: ${results.inmailFollowUps}`);
    console.log(`  Errors: ${results.errors.length}`);

    return results;
  } catch (error: any) {
    console.error('[InMail Master] ❌ Automation cycle failed:', error.message);
    results.errors.push(`Cycle failed: ${error.message}`);
    return results;
  } finally {
    isProcessing = false;
  }
}

/**
 * STEP 1: Profile Detection
 * Detect Open vs Closed profiles for prospects without analysis
 */
async function processProfileDetection(tenantId: string, results: any): Promise<void> {
  console.log('[InMail Master] STEP 1: Profile Detection');

  try {
    // Find prospects needing profile analysis
    const prospects = await prisma.prospect.findMany({
      where: {
        tenantId,
        profileSummary: null, // Infer profileAnalyzed: false from profileSummary being null
        linkedInUrl: { not: '' },
        status: { in: ['SCRAPED', 'ENRICHED', 'IN_PIPELINE'] },
      },
      take: BATCH_SIZE,
      orderBy: { createdAt: 'asc' },
    });

    if (prospects.length === 0) {
      console.log('[InMail Master] No prospects need profile detection');
      return;
    }

    console.log(`[InMail Master] Analyzing ${prospects.length} profiles...`);

    for (const prospect of prospects) {
      try {
        const detection = await inmailWorkflowService.detectProfileType(prospect.id, tenantId);
        
        console.log(
          `[InMail Master] ✅ ${prospect.fullName}: ` +
          `${detection.isOpenProfile ? 'Open Profile' : 'Closed Profile'}`
        );

        results.profilesDetected++;

        // Delay between detections
        await delay(getRandomDelay(5000, 10000));
      } catch (error: any) {
        console.error(`[InMail Master] Error detecting ${prospect.fullName}:`, error.message);
        results.errors.push(`Profile detection - ${prospect.fullName}: ${error.message}`);
      }
    }
  } catch (error: any) {
    console.error('[InMail Master] Profile detection step failed:', error.message);
    throw error;
  }
}

/**
 * STEP 2: Open Profile InMails
 * Send InMails immediately to Open Profiles (free InMail)
 */
async function processOpenProfileInMails(tenantId: string, results: any): Promise<void> {
  console.log('[InMail Master] STEP 2: Open Profile InMails');

  try {
    // Get LinkedIn account and check daily limit
    const linkedInAccount = await prisma.linkedInAccount.findFirst({
      where: {
        tenantId,
        isActive: true,
        status: 'OK',
      },
    });

    if (!linkedInAccount) {
      console.log('[InMail Master] No active LinkedIn account');
      return;
    }

    const limitCheck = await inmailWorkflowService.checkDailyLimit(linkedInAccount.id);
    
    if (!limitCheck.canSend) {
      console.log(
        `[InMail Master] Daily InMail limit reached: ` +
        `${limitCheck.limit - limitCheck.remaining}/${limitCheck.limit}`
      );
      return;
    }

    console.log(
      `[InMail Master] InMails available: ${limitCheck.remaining}/${limitCheck.limit}`
    );

    // Find Open Profiles ready for InMail
    const prospects = await prisma.prospect.findMany({
      where: {
        tenantId,
        isOpenProfile: true,
        profileSummary: { not: null }, // Infer profileAnalyzed from profileSummary
        inmailSent: false,
        status: { in: ['OPEN_PROFILE', 'INMAIL_READY_TO_REVIEW', 'READY_TO_SEND_INMAIL'] },
        linkedInUrl: { not: '' },
      },
      take: Math.min(BATCH_SIZE, limitCheck.remaining),
      orderBy: { createdAt: 'asc' },
    });

    if (prospects.length === 0) {
      console.log('[InMail Master] No Open Profiles ready for InMail');
      return;
    }

    console.log(`[InMail Master] Processing ${prospects.length} Open Profile InMails...`);

    for (const prospect of prospects) {
      try {
        // Generate InMail if not already generated
        if (!prospect.inmailSubject || !prospect.inmailMessage) {
          console.log(`[InMail Master] Generating InMail for ${prospect.fullName}...`);
          const generation = await inmailWorkflowService.generateInMailContent(prospect.id, tenantId);
          
          if (!generation.success) {
            console.error(`[InMail Master] Failed to generate: ${generation.error}`);
            results.errors.push(`InMail generation - ${prospect.fullName}: ${generation.error}`);
            continue;
          }
        }

        // Send InMail
        console.log(`[InMail Master] Sending InMail to ${prospect.fullName}...`);
        const sendResult = await inmailWorkflowService.sendInMail(prospect.id, tenantId);

        if (sendResult.success) {
          console.log(`[InMail Master] ✅ InMail sent to ${prospect.fullName}`);
          results.openProfileInmails++;
        } else {
          console.error(`[InMail Master] Failed to send: ${sendResult.error}`);
          results.errors.push(`InMail send - ${prospect.fullName}: ${sendResult.error}`);
        }

        // Random delay between sends
        await delay(getRandomDelay(MIN_DELAY_MS, MAX_DELAY_MS));
      } catch (error: any) {
        console.error(`[InMail Master] Error processing ${prospect.fullName}:`, error.message);
        results.errors.push(`Open profile InMail - ${prospect.fullName}: ${error.message}`);
      }
    }
  } catch (error: any) {
    console.error('[InMail Master] Open profile InMails step failed:', error.message);
    throw error;
  }
}

/**
 * STEP 3: Closed Profile Connections
 * Send connection requests to Closed Profiles
 */
async function processClosedProfileConnections(tenantId: string, results: any): Promise<void> {
  console.log('[InMail Master] STEP 3: Closed Profile Connections');

  try {
    // Find Closed Profiles needing connection request
    const prospects = await prisma.prospect.findMany({
      where: {
        tenantId,
        isOpenProfile: false,
        profileSummary: { not: null }, // Infer profileAnalyzed from profileSummary
        connectionStatus: 'NOT_CONNECTED',
        connectionSentAt: null,
        linkedInUrl: { not: '' },
      },
      take: BATCH_SIZE,
      orderBy: { createdAt: 'asc' },
    });

    if (prospects.length === 0) {
      console.log('[InMail Master] No Closed Profiles need connection requests');
      return;
    }

    console.log(`[InMail Master] Sending ${prospects.length} connection requests...`);

    for (const prospect of prospects) {
      try {
        console.log(`[InMail Master] Sending connection to ${prospect.fullName}...`);
        const result = await inmailWorkflowService.sendConnectionRequest(prospect.id, tenantId);

        if (result.success) {
          console.log(`[InMail Master] ✅ Connection sent to ${prospect.fullName}`);
          results.connectionsSent++;
        } else {
          console.error(`[InMail Master] Failed to send connection: ${result.error}`);
          results.errors.push(`Connection request - ${prospect.fullName}: ${result.error}`);
        }

        // Delay between connection requests
        await delay(getRandomDelay(MIN_DELAY_MS, MAX_DELAY_MS));
      } catch (error: any) {
        console.error(`[InMail Master] Error sending connection to ${prospect.fullName}:`, error.message);
        results.errors.push(`Connection - ${prospect.fullName}: ${error.message}`);
      }
    }
  } catch (error: any) {
    console.error('[InMail Master] Closed profile connections step failed:', error.message);
    throw error;
  }
}

/**
 * STEP 4: 7-Day Follow-up InMails
 * Send InMails to prospects with pending connections (7+ days old)
 */
async function process7DayFollowUpInMails(tenantId: string, results: any): Promise<void> {
  console.log('[InMail Master] STEP 4: 7-Day Follow-up InMails');

  try {
    // Check daily limit
    const linkedInAccount = await prisma.linkedInAccount.findFirst({
      where: { tenantId, isActive: true, status: 'OK' },
    });

    if (!linkedInAccount) return;

    const limitCheck = await inmailWorkflowService.checkDailyLimit(linkedInAccount.id);
    if (!limitCheck.canSend) {
      console.log('[InMail Master] Daily limit reached, skipping follow-ups');
      return;
    }

    // Find prospects needing 7-day follow-up
    const prospects = await inmailWorkflowService.findProspectsNeedingFollowUpInMail(
      tenantId,
      Math.min(BATCH_SIZE, limitCheck.remaining)
    );

    if (prospects.length === 0) {
      console.log('[InMail Master] No prospects need 7-day follow-up InMails');
      return;
    }

    console.log(`[InMail Master] Processing ${prospects.length} 7-day follow-up InMails...`);

    for (const prospect of prospects) {
      try {
        // Generate InMail
        console.log(`[InMail Master] Generating follow-up InMail for ${prospect.fullName}...`);
        const generation = await inmailWorkflowService.generateInMailContent(prospect.id, tenantId);

        if (!generation.success) {
          console.error(`[InMail Master] Failed to generate: ${generation.error}`);
          results.errors.push(`7-day InMail generation - ${prospect.fullName}: ${generation.error}`);
          continue;
        }

        // Send InMail
        console.log(`[InMail Master] Sending 7-day follow-up InMail to ${prospect.fullName}...`);
        const sendResult = await inmailWorkflowService.sendInMail(prospect.id, tenantId);

        if (sendResult.success) {
          console.log(`[InMail Master] ✅ 7-day follow-up InMail sent to ${prospect.fullName}`);
          results.followUpInmails++;
        } else {
          console.error(`[InMail Master] Failed to send: ${sendResult.error}`);
          results.errors.push(`7-day InMail send - ${prospect.fullName}: ${sendResult.error}`);
        }

        await delay(getRandomDelay(MIN_DELAY_MS, MAX_DELAY_MS));
      } catch (error: any) {
        console.error(`[InMail Master] Error processing ${prospect.fullName}:`, error.message);
        results.errors.push(`7-day follow-up - ${prospect.fullName}: ${error.message}`);
      }
    }
  } catch (error: any) {
    console.error('[InMail Master] 7-day follow-up step failed:', error.message);
    throw error;
  }
}

/**
 * STEP 5: Rejection InMails
 * Send InMails to prospects whose connection was rejected
 */
async function processRejectionInMails(tenantId: string, results: any): Promise<void> {
  console.log('[InMail Master] STEP 5: Rejection InMails');

  try {
    // Check daily limit
    const linkedInAccount = await prisma.linkedInAccount.findFirst({
      where: { tenantId, isActive: true, status: 'OK' },
    });

    if (!linkedInAccount) return;

    const limitCheck = await inmailWorkflowService.checkDailyLimit(linkedInAccount.id);
    if (!limitCheck.canSend) {
      console.log('[InMail Master] Daily limit reached, skipping rejection InMails');
      return;
    }

    // Find rejected prospects
    const prospects = await inmailWorkflowService.findRejectedProspectsNeedingInMail(
      tenantId,
      Math.min(BATCH_SIZE, limitCheck.remaining)
    );

    if (prospects.length === 0) {
      console.log('[InMail Master] No rejected prospects need InMails');
      return;
    }

    console.log(`[InMail Master] Processing ${prospects.length} rejection InMails...`);

    for (const prospect of prospects) {
      try {
        // Generate InMail
        console.log(`[InMail Master] Generating rejection InMail for ${prospect.fullName}...`);
        const generation = await inmailWorkflowService.generateInMailContent(prospect.id, tenantId);

        if (!generation.success) {
          console.error(`[InMail Master] Failed to generate: ${generation.error}`);
          results.errors.push(`Rejection InMail generation - ${prospect.fullName}: ${generation.error}`);
          continue;
        }

        // Send InMail
        console.log(`[InMail Master] Sending rejection InMail to ${prospect.fullName}...`);
        const sendResult = await inmailWorkflowService.sendInMail(prospect.id, tenantId);

        if (sendResult.success) {
          console.log(`[InMail Master] ✅ Rejection InMail sent to ${prospect.fullName}`);
          results.rejectionInmails++;
        } else {
          console.error(`[InMail Master] Failed to send: ${sendResult.error}`);
          results.errors.push(`Rejection InMail send - ${prospect.fullName}: ${sendResult.error}`);
        }

        await delay(getRandomDelay(MIN_DELAY_MS, MAX_DELAY_MS));
      } catch (error: any) {
        console.error(`[InMail Master] Error processing ${prospect.fullName}:`, error.message);
        results.errors.push(`Rejection InMail - ${prospect.fullName}: ${error.message}`);
      }
    }
  } catch (error: any) {
    console.error('[InMail Master] Rejection InMails step failed:', error.message);
    throw error;
  }
}

/**
 * STEP 6: InMail Follow-ups
 * Send follow-up InMails to prospects who didn't reply after 7 days
 */
async function processInMailFollowUps(tenantId: string, results: any): Promise<void> {
  console.log('[InMail Master] STEP 6: InMail Follow-ups');

  try {
    // Check daily limit
    const linkedInAccount = await prisma.linkedInAccount.findFirst({
      where: { tenantId, isActive: true, status: 'OK' },
    });

    if (!linkedInAccount) return;

    const limitCheck = await inmailWorkflowService.checkDailyLimit(linkedInAccount.id);
    if (!limitCheck.canSend) {
      console.log('[InMail Master] Daily limit reached, skipping InMail follow-ups');
      return;
    }

    // Find InMails needing follow-up
    const prospects = await inmailWorkflowService.findInMailsNeedingFollowUp(
      tenantId,
      Math.min(BATCH_SIZE, limitCheck.remaining)
    );

    if (prospects.length === 0) {
      console.log('[InMail Master] No InMails need follow-ups');
      return;
    }

    console.log(`[InMail Master] Processing ${prospects.length} InMail follow-ups...`);

    for (const prospect of prospects) {
      try {
        // Generate follow-up InMail
        console.log(`[InMail Master] Generating InMail follow-up for ${prospect.fullName}...`);
        const generation = await inmailWorkflowService.generateFollowUpInMail(prospect.id, tenantId);

        if (!generation.success) {
          console.error(`[InMail Master] Failed to generate: ${generation.error}`);
          results.errors.push(`InMail follow-up generation - ${prospect.fullName}: ${generation.error}`);
          continue;
        }

        // Send follow-up InMail
        console.log(`[InMail Master] Sending InMail follow-up to ${prospect.fullName}...`);
        const sendResult = await inmailWorkflowService.sendInMail(prospect.id, tenantId);

        if (sendResult.success) {
          console.log(`[InMail Master] ✅ InMail follow-up sent to ${prospect.fullName}`);
          results.inmailFollowUps++;
        } else {
          console.error(`[InMail Master] Failed to send: ${sendResult.error}`);
          results.errors.push(`InMail follow-up send - ${prospect.fullName}: ${sendResult.error}`);
        }

        await delay(getRandomDelay(MIN_DELAY_MS, MAX_DELAY_MS));
      } catch (error: any) {
        console.error(`[InMail Master] Error processing ${prospect.fullName}:`, error.message);
        results.errors.push(`InMail follow-up - ${prospect.fullName}: ${error.message}`);
      }
    }
  } catch (error: any) {
    console.error('[InMail Master] InMail follow-ups step failed:', error.message);
    throw error;
  }
}

/**
 * Utility functions
 */
function getRandomDelay(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Manual trigger for API endpoint
 */
export async function triggerInmailAutomation(): Promise<{
  success: boolean;
  message: string;
  results?: any;
}> {
  try {
    console.log('[InMail Master] 🚀 Manual automation triggered');
    const results = await runInmailAutomationCycle();

    return {
      success: true,
      message: 'InMail automation cycle complete',
      results,
    };
  } catch (error: any) {
    return {
      success: false,
      message: `Automation failed: ${error.message}`,
    };
  }
}
