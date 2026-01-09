import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { inmailService } from '../modules/inmail/inmail.service.js';
import { aiConfig } from '../config/openai.js';

/**
 * Step 9: InMail Generation Cron Job
 * 
 * What It Does (In Plain English):
 * This cron job finds Open Profile prospects and generates personalized InMail 
 * content (subject line + message) using AI. Open Profiles can receive free InMails
 * without needing a connection request first.
 * 
 * How It Works:
 * A. Find Open Profile Prospects
 *    1. Search database for prospects with:
 *       - isOpenProfile = true
 *       - Status = "OPEN_PROFILE"
 *       - Has LinkedIn URL
 *       - Has Profile Analysis (profileSummary not null)
 *       - No InMail created yet (inmailSubject is null)
 * 
 * B. Generate InMail Content via AI
 *    2. For each prospect, generate:
 *       - Catchy subject line (5-10 words)
 *       - Personalized InMail message body
 * 
 * C. Update Airtable (Database)
 *    3. Update Prospect Record:
 *       - inmailSubject → [generated subject]
 *       - inmailMessage → [generated message]
 *       - inmailGeneratedAt → now
 *       - Status → "INMAIL_READY_TO_REVIEW"
 * 
 * Schedule:
 * - Runs at 9:30 AM and 6:00 PM daily
 * - Can also be triggered manually
 */

// Configuration
const BATCH_SIZE = 10; // Process up to 10 prospects per run
const DELAY_BETWEEN_PROSPECTS_MS = 2000; // 2 seconds between AI calls

// Track if already running to prevent overlapping executions
let isProcessing = false;

/**
 * Start the InMail Generation cron job
 * Schedule: 9:30 AM and 6:00 PM daily
 */
export function startInmailGenerationCron() {
  // Run at 9:30 AM daily
  cron.schedule('30 9 * * *', async () => {
    console.log('[Step 9 InMail Gen] 🌅 Morning run (9:30 AM) - Starting InMail generation...');
    await runInmailGeneration();
  });

  // Run at 6:00 PM daily
  cron.schedule('0 18 * * *', async () => {
    console.log('[Step 9 InMail Gen] 🌆 Evening run (6:00 PM) - Starting InMail generation...');
    await runInmailGeneration();
  });

  console.log('✅ Step 9: InMail Generation cron job started');
  console.log('   Schedule: 9:30 AM and 6:00 PM daily');
}

/**
 * Main InMail generation function
 */
export async function runInmailGeneration(): Promise<{
  processed: number;
  generated: number;
  failed: number;
  errors: string[];
}> {
  const results = {
    processed: 0,
    generated: 0,
    failed: 0,
    errors: [] as string[],
  };

  // Prevent concurrent runs
  if (isProcessing) {
    console.log('[Step 9 InMail Gen] ⚠️ Already processing, skipping this run');
    return results;
  }

  isProcessing = true;

  try {
    // Check if AI is available
    if (!aiConfig.enabled) {
      console.error('[Step 9 InMail Gen] ❌ AI features not available. Check API key configuration.');
      results.errors.push('AI features not configured');
      isProcessing = false;
      return results;
    }

    // Get all tenants with Open Profile prospects
    const tenantsWithOpenProfiles = await prisma.tenant.findMany({
      where: {
        prospects: {
          some: {
            isOpenProfile: true,
            status: 'OPEN_PROFILE',
            linkedInUrl: { not: '' },
            profileSummary: { not: null },
            inmailSubject: null,
          },
        },
      },
      select: { id: true, name: true },
    });

    if (tenantsWithOpenProfiles.length === 0) {
      console.log('[Step 9 InMail Gen] ✅ No Open Profile prospects need InMail generation');
      isProcessing = false;
      return results;
    }

    console.log(`[Step 9 InMail Gen] 📋 Found ${tenantsWithOpenProfiles.length} tenants with Open Profile prospects`);

    // Process each tenant
    for (const tenant of tenantsWithOpenProfiles) {
      console.log(`[Step 9 InMail Gen] Processing tenant: ${tenant.name}`);

      // Find prospects needing InMail generation
      const prospects = await prisma.prospect.findMany({
        where: {
          tenantId: tenant.id,
          isOpenProfile: true,
          status: 'OPEN_PROFILE',
          linkedInUrl: { not: '' },
          profileSummary: { not: null },
          inmailSubject: null,
        },
        select: {
          id: true,
          fullName: true,
          tenantId: true,
        },
        take: BATCH_SIZE,
        orderBy: { createdAt: 'desc' },
      });

      if (prospects.length === 0) {
        continue;
      }

      console.log(`[Step 9 InMail Gen] Found ${prospects.length} prospects for tenant ${tenant.name}`);

      // Process each prospect
      for (const prospect of prospects) {
        results.processed++;

        try {
          console.log(`[Step 9 InMail Gen] 🤖 Generating InMail for ${prospect.fullName}...`);

          const result = await inmailService.generateInmailContent(prospect.id, prospect.tenantId);

          if (result.success) {
            console.log(`[Step 9 InMail Gen] ✅ Generated InMail for ${prospect.fullName}:`, {
              subjectLength: result.subject?.length || 0,
              messageLength: result.message?.length || 0,
            });
            results.generated++;
          } else {
            console.error(`[Step 9 InMail Gen] ❌ Failed for ${prospect.fullName}: ${result.error}`);
            results.failed++;
            results.errors.push(`${prospect.fullName}: ${result.error}`);
          }

          // Delay between prospects
          if (results.processed < prospects.length) {
            await delay(DELAY_BETWEEN_PROSPECTS_MS);
          }
        } catch (error: any) {
          console.error(`[Step 9 InMail Gen] ❌ Error for ${prospect.fullName}:`, error.message);
          results.failed++;
          results.errors.push(`${prospect.fullName}: ${error.message}`);
          await delay(DELAY_BETWEEN_PROSPECTS_MS);
        }
      }
    }

    // Log summary
    console.log(`[Step 9 InMail Gen] 📊 InMail generation complete:`, {
      processed: results.processed,
      generated: results.generated,
      failed: results.failed,
    });

    return results;
  } catch (error: any) {
    console.error('[Step 9 InMail Gen] ❌ Job failed:', error.message);
    results.errors.push(`Job failed: ${error.message}`);
    return results;
  } finally {
    isProcessing = false;
  }
}

/**
 * Manual trigger function for API endpoint
 */
export async function triggerInmailGeneration(): Promise<{
  success: boolean;
  message: string;
  results?: {
    processed: number;
    generated: number;
    failed: number;
    errors: string[];
  };
}> {
  try {
    console.log('[Step 9 InMail Gen] 🚀 Manual InMail generation triggered');
    const results = await runInmailGeneration();

    return {
      success: true,
      message: `InMail generation complete: ${results.generated} generated, ${results.failed} failed out of ${results.processed} processed`,
      results,
    };
  } catch (error: any) {
    return {
      success: false,
      message: `InMail generation failed: ${error.message}`,
    };
  }
}

/**
 * Get stats for dashboard
 */
export async function getInmailGenerationStats(tenantId: string): Promise<{
  pendingGeneration: number;
  readyToReview: number;
  readyToSend: number;
  sent: number;
  replied: number;
}> {
  const [pendingGeneration, readyToReview, readyToSend, sent, replied] = await Promise.all([
    prisma.prospect.count({
      where: {
        tenantId,
        isOpenProfile: true,
        status: 'OPEN_PROFILE',
        profileSummary: { not: null },
        inmailSubject: null,
      },
    }),
    prisma.prospect.count({
      where: {
        tenantId,
        status: 'INMAIL_READY_TO_REVIEW',
      },
    }),
    prisma.prospect.count({
      where: {
        tenantId,
        status: 'READY_TO_SEND_INMAIL',
      },
    }),
    prisma.prospect.count({
      where: {
        tenantId,
        status: 'INMAIL_SENT',
      },
    }),
    prisma.prospect.count({
      where: {
        tenantId,
        isOpenProfile: true,
        inmailSent: true,
        hasReplied: true,
      },
    }),
  ]);

  return {
    pendingGeneration,
    readyToReview,
    readyToSend,
    sent,
    replied,
  };
}

/**
 * Helper delay function
 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

