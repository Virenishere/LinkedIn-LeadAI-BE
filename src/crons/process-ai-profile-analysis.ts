import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { aiService } from '../modules/ai/ai.service.js';

/**
 * Step 6: AI Profile Analysis Cron Job
 * 
 * What It Does (In Plain English):
 * Think of this like having a really smart assistant read someone's LinkedIn profile 
 * and write you a summary. It uses AI (GPT) to understand their background, interests, 
 * and what makes them unique.
 * 
 * How It Works:
 * 1. Find Profiles to Analyze - Searches database for:
 *    - Records with Status = "IN_PIPELINE" (not yet processed)
 *    - Has LinkedIn URL
 *    - Does NOT have a profile analysis yet (profileSummary is null)
 *    - Limit: 1 record at a time (to avoid rate limits)
 * 
 * 2. Extract Profile Data - Pulls:
 *    - Full Name, Headline, Summary, Job Description, Location, Company info
 * 
 * 3. Call OpenAI/GPT - Sends a prompt asking for:
 *    - What they do
 *    - What they care about
 *    - Potential pain points
 *    - How to personalize outreach
 * 
 * 4. Store Analysis - Saves AI output:
 *    - profileSummary field gets filled
 *    - painPoints and interests are stored
 *    - enrichedAt timestamp is set
 * 
 * 5. Move to Next Status - Updates:
 *    - getRequest = "Done"
 *    - Status stays as "IN_PIPELINE" or "OPEN_PROFILE" (no change)
 * 
 * Why It Matters:
 * The profile analysis makes messages feel personal and human. Instead of 
 * "Hi, I saw your profile", messages reference specific details like 
 * "I noticed you've been working on [project] for 3 years..."
 * 
 * Schedule: Runs every 15 minutes
 */

// Configuration
const BATCH_SIZE = 5; // Process up to 5 profiles per run (to stay within rate limits)
const DELAY_BETWEEN_ANALYSES_MS = 3000; // 3 seconds between AI calls to avoid rate limits

// Track if already running to prevent overlapping executions
let isProcessing = false;

export function startAIProfileAnalysisCron() {
  // Run every 15 minutes
  cron.schedule('*/15 * * * *', async () => {
    console.log('[Step 6 Cron] 🧠 Starting AI profile analysis...');
    
    try {
      await processProfileAnalysis();
    } catch (error: any) {
      console.error('[Step 6 Cron] ❌ Profile analysis failed:', error.message);
    }
  });

  console.log('✅ Step 6: AI Profile Analysis cron job started (runs every 15 minutes)');
}

/**
 * Main profile analysis function - can also be called manually
 */
export async function processProfileAnalysis(): Promise<{
  processed: number;
  analyzed: number;
  failed: number;
  errors: string[];
}> {
  const results = {
    processed: 0,
    analyzed: 0,
    failed: 0,
    errors: [] as string[],
  };

  // Prevent concurrent runs
  if (isProcessing) {
    console.log('[Step 6 Cron] ⚠️ Already processing, skipping this run');
    return results;
  }

  isProcessing = true;

  try {
    // Step 1: Find profiles that need AI analysis
    // Criteria: IN_PIPELINE status, has LinkedIn URL, no profile analysis yet
    const prospectsToAnalyze = await prisma.prospect.findMany({
      where: {
        // Must be in pipeline (new prospects from scraping)
        status: {
          in: ['IN_PIPELINE', 'OPEN_PROFILE'],
        },
        // Must have LinkedIn URL
        linkedInUrl: {
          not: '',
        },
        // Must NOT have been analyzed yet (no profileSummary)
        OR: [
          { profileSummary: null },
          { profileSummary: '' },
        ],
        // Must NOT have enrichedAt set
        enrichedAt: null,
      },
      select: {
        id: true,
        tenantId: true,
        fullName: true,
        firstName: true,
        lastName: true,
        headline: true,
        summary: true,
        jobDescription: true,
        location: true,
        company: true,
        position: true,
        isOpenProfile: true,
        status: true,
        linkedInUrl: true,
      },
      take: BATCH_SIZE,
      orderBy: {
        createdAt: 'asc', // Process oldest first (FIFO)
      },
    });

    if (prospectsToAnalyze.length === 0) {
      console.log('[Step 6 Cron] ✅ No profiles need AI analysis');
      isProcessing = false;
      return results;
    }

    console.log(`[Step 6 Cron] 📋 Found ${prospectsToAnalyze.length} profiles to analyze`);

    // Step 2: Process each prospect
    for (const prospect of prospectsToAnalyze) {
      results.processed++;

      try {
        console.log(`[Step 6 Cron] 🔍 Analyzing ${prospect.fullName}...`);

        // Step 3: Call AI service to analyze the profile
        // This will call OpenAI/DeepSeek with the profile data
        const analysis = await aiService.analyzeProfile(prospect.id, prospect.tenantId);

        // Step 4: Update prospect with Step 6 specific fields
        // Note: aiService.analyzeProfile already saves profileSummary, painPoints, interests, enrichedAt
        // We just need to update getRequest and ensure status is correct per spec
        await prisma.prospect.update({
          where: { id: prospect.id },
          data: {
            // Step 6 spec: getRequest = "Done" after analysis
            getRequest: 'Done',
            // Step 6 spec: Status stays as IN_PIPELINE or OPEN_PROFILE (based on isOpenProfile)
            // Don't change to ENRICHED - keep the pipeline status
            status: prospect.isOpenProfile ? 'OPEN_PROFILE' : 'IN_PIPELINE',
          },
        });

        console.log(`[Step 6 Cron] ✅ Analyzed ${prospect.fullName}:`, {
          summary: analysis.summary.substring(0, 50) + '...',
          painPoints: analysis.painPoints.length,
          interests: analysis.interests.length,
        });

        results.analyzed++;

        // Add delay between AI calls to avoid rate limiting
        if (results.processed < prospectsToAnalyze.length) {
          await delay(DELAY_BETWEEN_ANALYSES_MS);
        }

      } catch (error: any) {
        console.error(`[Step 6 Cron] ❌ Error analyzing ${prospect.fullName}:`, error.message);
        results.failed++;
        results.errors.push(`${prospect.fullName}: ${error.message}`);

        // Mark as failed but don't block future retries
        // Just log and continue to next prospect
        await delay(DELAY_BETWEEN_ANALYSES_MS);
      }
    }

    // Log summary
    console.log(`[Step 6 Cron] 📊 Profile analysis complete:`, {
      processed: results.processed,
      analyzed: results.analyzed,
      failed: results.failed,
    });

    return results;

  } catch (error: any) {
    console.error('[Step 6 Cron] ❌ Profile analysis job failed:', error.message);
    results.errors.push(`Job failed: ${error.message}`);
    return results;
  } finally {
    isProcessing = false;
  }
}

/**
 * Manual trigger function for API endpoint
 * Allows triggering profile analysis on-demand
 */
export async function triggerProfileAnalysis(): Promise<{
  success: boolean;
  message: string;
  results?: {
    processed: number;
    analyzed: number;
    failed: number;
    errors: string[];
  };
}> {
  try {
    console.log('[Step 6] 🚀 Manual profile analysis triggered');
    const results = await processProfileAnalysis();
    
    return {
      success: true,
      message: `Profile analysis complete: ${results.analyzed} analyzed, ${results.failed} failed out of ${results.processed} processed`,
      results,
    };
  } catch (error: any) {
    return {
      success: false,
      message: `Profile analysis failed: ${error.message}`,
    };
  }
}

/**
 * Analyze a single prospect by ID (for API calls)
 */
export async function analyzeProspectById(prospectId: string, tenantId: string): Promise<{
  success: boolean;
  message: string;
  analysis?: {
    summary: string;
    painPoints: string[];
    interests: string[];
  };
}> {
  try {
    // Get the prospect
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId,
      },
    });

    if (!prospect) {
      return {
        success: false,
        message: 'Prospect not found',
      };
    }

    // Check if already analyzed
    if (prospect.profileSummary && prospect.enrichedAt) {
      return {
        success: true,
        message: 'Prospect already analyzed',
        analysis: {
          summary: prospect.profileSummary,
          painPoints: (prospect.painPoints as string[]) || [],
          interests: (prospect.interests as string[]) || [],
        },
      };
    }

    // Analyze the profile
    const analysis = await aiService.analyzeProfile(prospectId, tenantId);

    // Update getRequest per Step 6 spec
    await prisma.prospect.update({
      where: { id: prospectId },
      data: {
        getRequest: 'Done',
        // Keep status as IN_PIPELINE or OPEN_PROFILE
        status: prospect.isOpenProfile ? 'OPEN_PROFILE' : 'IN_PIPELINE',
      },
    });

    return {
      success: true,
      message: 'Profile analyzed successfully',
      analysis,
    };
  } catch (error: any) {
    return {
      success: false,
      message: `Analysis failed: ${error.message}`,
    };
  }
}

/**
 * Get prospects pending analysis (for dashboard/UI)
 */
export async function getProspectsPendingAnalysis(tenantId: string, limit: number = 50): Promise<{
  total: number;
  prospects: Array<{
    id: string;
    fullName: string;
    headline: string | null;
    company: string | null;
    status: string;
    createdAt: Date;
  }>;
}> {
  const [total, prospects] = await Promise.all([
    prisma.prospect.count({
      where: {
        tenantId,
        status: { in: ['IN_PIPELINE', 'OPEN_PROFILE'] },
        linkedInUrl: { not: '' },
        OR: [
          { profileSummary: null },
          { profileSummary: '' },
        ],
        enrichedAt: null,
      },
    }),
    prisma.prospect.findMany({
      where: {
        tenantId,
        status: { in: ['IN_PIPELINE', 'OPEN_PROFILE'] },
        linkedInUrl: { not: '' },
        OR: [
          { profileSummary: null },
          { profileSummary: '' },
        ],
        enrichedAt: null,
      },
      select: {
        id: true,
        fullName: true,
        headline: true,
        company: true,
        status: true,
        createdAt: true,
      },
      take: limit,
      orderBy: { createdAt: 'asc' },
    }),
  ]);

  return { total, prospects };
}

/**
 * Helper function for delays
 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

