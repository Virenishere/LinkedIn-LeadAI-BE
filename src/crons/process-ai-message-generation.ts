import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { openai, aiConfig } from '../config/openai.js';
import {
  step7Message1Prompt,
  step7Message2Prompt,
  step7Message3Prompt,
  step7Message1Alt1Prompt,
  step7Message1Alt2Prompt,
  step7Message1Alt3Prompt,
  STEP7_SYSTEM_PROMPT,
  type Step7ProspectData,
} from '../modules/ai/prompts/step7-messages.js';

/**
 * Step 7: AI Message Generation Cron Job
 * 
 * What It Does (In Plain English):
 * This is like having a professional writer create personalized messages for each 
 * person who accepted your connection request. It uses AI to write messages that 
 * sound natural and reference specific things from their profile.
 * 
 * How It Works:
 * A. Find Someone to Message
 *    1. Search database for ONE person with:
 *       - Status = "ACCEPTED_REQUEST"
 *       - Channel = "Linkedin"
 *       - Has LinkedIn URL
 *       - hasReplied = false
 *       - Has Profile Analysis (profileSummary not null)
 *       - Sorted by enrichedAt DESC (newest first)
 * 
 * B. Generate Messages Using AI
 *    2. Call DeepSeek/GPT with a detailed prompt that includes:
 *       - Their Full Name
 *       - Their LinkedIn Profile Analysis
 *       - Instructions on tone, structure, formatting, goal
 *    3. AI Generates 4+ Message Variations:
 *       - Message 1.1 - First message (main opener)
 *       - Message 2 - Follow-up if no response after 3-4 days
 *       - Message 3 - Final follow-up with soft offer/link
 *       - Message 1.2, 1.3, 1.4 - Alternative versions
 * 
 * C. Store Messages in Database
 *    4. Update Prospect Record:
 *       - Status → "READY_TO_SEND"
 *       - adjustedMessage1 → First message
 *       - adjustedMessage2 → Second message
 *       - adjustedMessage3 → Third message
 *       - adjustedMessage1Alt1/2/3 → Alternative versions
 *       - messageVariation → "B" (tracks which prompt version)
 *       - sentFirstMessage → false
 *       - sentSecondMessage → false
 *       - sentThirdMessage → false
 * 
 * D. Restart Workflow
 *    5. Re-Run itself to process the next person
 * 
 * Schedule:
 * - Runs at 5:30 PM and 9:00 AM daily (as per spec)
 * - Can also be triggered manually
 */

// Configuration
const BATCH_SIZE = 10; // Process up to 10 prospects per run
const DELAY_BETWEEN_PROSPECTS_MS = 2000; // 2 seconds between AI calls
const MAX_RETRIES = 3;
const CURRENT_VARIATION = 'B'; // Track which prompt version we're using

// Track if already running to prevent overlapping executions
let isProcessing = false;

/**
 * Start the Step 7 cron job
 * Schedule: 5:30 PM and 9:00 AM daily
 */
export function startAIMessageGenerationCron() {
  // Run at 9:00 AM daily
  cron.schedule('0 9 * * *', async () => {
    console.log('[Step 7 Cron] 🌅 Morning run (9:00 AM) - Starting AI message generation...');
    await runMessageGeneration();
  });

  // Run at 5:30 PM daily
  cron.schedule('30 17 * * *', async () => {
    console.log('[Step 7 Cron] 🌆 Evening run (5:30 PM) - Starting AI message generation...');
    await runMessageGeneration();
  });

  console.log('✅ Step 7: AI Message Generation cron job started');
  console.log('   Schedule: 9:00 AM and 5:30 PM daily');
}

/**
 * Main message generation function
 */
export async function runMessageGeneration(): Promise<{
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
    console.log('[Step 7 Cron] ⚠️ Already processing, skipping this run');
    return results;
  }

  isProcessing = true;

  try {
    // Check if AI is available
    if (!aiConfig.enabled || !openai) {
      console.error('[Step 7 Cron] ❌ AI features not available. Check API key configuration.');
      results.errors.push('AI features not configured');
      isProcessing = false;
      return results;
    }

    // Step A: Find prospects to message
    const prospectsToProcess = await findProspectsForMessageGeneration();

    if (prospectsToProcess.length === 0) {
      console.log('[Step 7 Cron] ✅ No prospects need message generation');
      isProcessing = false;
      return results;
    }

    console.log(`[Step 7 Cron] 📋 Found ${prospectsToProcess.length} prospects to generate messages for`);

    // Step B & C: Process each prospect
    for (const prospect of prospectsToProcess) {
      results.processed++;

      try {
        console.log(`[Step 7 Cron] 🤖 Generating messages for ${prospect.fullName}...`);

        // Generate all messages
        const messages = await generateAllMessages(prospect);

        // Update prospect with generated messages
        await prisma.prospect.update({
          where: { id: prospect.id },
          data: {
            // Step 7: Store generated messages
            adjustedMessage1: messages.message1,
            adjustedMessage2: messages.message2,
            adjustedMessage3: messages.message3,
            adjustedMessage1Alt1: messages.message1Alt1,
            adjustedMessage1Alt2: messages.message1Alt2,
            adjustedMessage1Alt3: messages.message1Alt3,
            
            // Update tracking fields
            messageVariation: CURRENT_VARIATION,
            messagesGeneratedAt: new Date(),
            
            // Reset sent flags
            sentFirstMessage: false,
            sentSecondMessage: false,
            sentThirdMessage: false,
            
            // Update status to READY_TO_SEND
            status: 'READY_TO_SEND',
          },
        });

        console.log(`[Step 7 Cron] ✅ Generated messages for ${prospect.fullName}:`, {
          message1Length: messages.message1?.length || 0,
          message2Length: messages.message2?.length || 0,
          message3Length: messages.message3?.length || 0,
          hasAlternatives: !!(messages.message1Alt1 || messages.message1Alt2 || messages.message1Alt3),
        });

        results.generated++;

        // Log AI usage
        await logAIUsage(prospect.tenantId, 6); // 6 AI calls per prospect

        // Delay between prospects
        if (results.processed < prospectsToProcess.length) {
          await delay(DELAY_BETWEEN_PROSPECTS_MS);
        }

      } catch (error: any) {
        console.error(`[Step 7 Cron] ❌ Error generating messages for ${prospect.fullName}:`, error.message);
        results.failed++;
        results.errors.push(`${prospect.fullName}: ${error.message}`);

        // Continue to next prospect
        await delay(DELAY_BETWEEN_PROSPECTS_MS);
      }
    }

    // Log summary
    console.log(`[Step 7 Cron] 📊 Message generation complete:`, {
      processed: results.processed,
      generated: results.generated,
      failed: results.failed,
    });

    return results;

  } catch (error: any) {
    console.error('[Step 7 Cron] ❌ Message generation job failed:', error.message);
    results.errors.push(`Job failed: ${error.message}`);
    return results;
  } finally {
    isProcessing = false;
  }
}

/**
 * Find prospects that need message generation
 * Criteria:
 * - Status = "ACCEPTED_REQUEST"
 * - Channel = "Linkedin"
 * - Has LinkedIn URL
 * - hasReplied = false
 * - Has Profile Analysis (profileSummary not null)
 * - No messages generated yet (adjustedMessage1 is null)
 */
async function findProspectsForMessageGeneration() {
  return prisma.prospect.findMany({
    where: {
      status: 'ACCEPTED_REQUEST',
      channel: 'Linkedin',
      linkedInUrl: {
        not: '',
      },
      hasReplied: false,
      // Must have profile analysis
      profileSummary: {
        not: null,
      },
      // Must NOT have messages generated yet
      adjustedMessage1: null,
    },
    select: {
      id: true,
      tenantId: true,
      firstName: true,
      lastName: true,
      fullName: true,
      headline: true,
      company: true,
      position: true,
      location: true,
      profileSummary: true,
      painPoints: true,
      interests: true,
      linkedInUrl: true,
      enrichedAt: true,
    },
    take: BATCH_SIZE,
    orderBy: {
      enrichedAt: 'desc', // Process newest first
    },
  });
}

/**
 * Generate all messages for a prospect using AI
 */
async function generateAllMessages(prospect: any): Promise<{
  message1: string | null;
  message2: string | null;
  message3: string | null;
  message1Alt1: string | null;
  message1Alt2: string | null;
  message1Alt3: string | null;
}> {
  // Prepare prospect data for prompts
  const prospectData: Step7ProspectData = {
    firstName: prospect.firstName,
    lastName: prospect.lastName,
    fullName: prospect.fullName,
    headline: prospect.headline || undefined,
    company: prospect.company || undefined,
    position: prospect.position || undefined,
    location: prospect.location || undefined,
    profileSummary: prospect.profileSummary || undefined,
    painPoints: Array.isArray(prospect.painPoints) ? prospect.painPoints : 
                (prospect.painPoints ? [prospect.painPoints] : undefined),
    interests: Array.isArray(prospect.interests) ? prospect.interests :
               (prospect.interests ? [prospect.interests] : undefined),
  };

  // Generate main messages (required)
  const [message1, message2, message3] = await Promise.all([
    generateSingleMessage(step7Message1Prompt(prospectData), 'Message 1.1'),
    generateSingleMessage(step7Message2Prompt(prospectData), 'Message 2'),
    generateSingleMessage(step7Message3Prompt(prospectData), 'Message 3'),
  ]);

  // Generate alternative versions (optional - don't fail if these fail)
  let message1Alt1: string | null = null;
  let message1Alt2: string | null = null;
  let message1Alt3: string | null = null;

  try {
    [message1Alt1, message1Alt2, message1Alt3] = await Promise.all([
      generateSingleMessage(step7Message1Alt1Prompt(prospectData), 'Message 1.2').catch(() => null),
      generateSingleMessage(step7Message1Alt2Prompt(prospectData), 'Message 1.3').catch(() => null),
      generateSingleMessage(step7Message1Alt3Prompt(prospectData), 'Message 1.4').catch(() => null),
    ]);
  } catch (error) {
    console.warn('[Step 7] Alternative messages failed, continuing with main messages');
  }

  return {
    message1,
    message2,
    message3,
    message1Alt1,
    message1Alt2,
    message1Alt3,
  };
}

/**
 * Generate a single message using AI
 */
async function generateSingleMessage(prompt: string, messageType: string): Promise<string> {
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const response = await openai!.chat.completions.create({
        model: aiConfig.model,
        messages: [
          {
            role: 'system',
            content: STEP7_SYSTEM_PROMPT,
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        temperature: 0.8, // Higher temperature for more creative/varied messages
        max_tokens: 500,
      });

      const content = response.choices[0]?.message?.content?.trim();

      if (!content) {
        throw new Error(`No content received for ${messageType}`);
      }

      return content;

    } catch (error: any) {
      lastError = error;
      console.warn(`[Step 7] ${messageType} generation attempt ${attempt} failed:`, error.message);

      if (attempt < MAX_RETRIES) {
        await delay(1000 * attempt); // Exponential backoff
      }
    }
  }

  throw new Error(`Failed to generate ${messageType} after ${MAX_RETRIES} attempts: ${lastError?.message}`);
}

/**
 * Log AI usage for billing
 */
async function logAIUsage(tenantId: string, count: number = 1) {
  const currentMonth = new Date().toISOString().slice(0, 7);

  await prisma.usageLog.upsert({
    where: {
      tenantId_resourceType_month: {
        tenantId,
        resourceType: 'AI_REQUEST',
        month: currentMonth,
      },
    },
    update: {
      count: { increment: count },
    },
    create: {
      tenantId,
      resourceType: 'AI_REQUEST',
      month: currentMonth,
      count,
    },
  });
}

/**
 * Manual trigger function for API endpoint
 */
export async function triggerMessageGeneration(): Promise<{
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
    console.log('[Step 7] 🚀 Manual message generation triggered');
    const results = await runMessageGeneration();

    return {
      success: true,
      message: `Message generation complete: ${results.generated} generated, ${results.failed} failed out of ${results.processed} processed`,
      results,
    };
  } catch (error: any) {
    return {
      success: false,
      message: `Message generation failed: ${error.message}`,
    };
  }
}

/**
 * Generate messages for a single prospect by ID (for API calls)
 */
export async function generateMessagesForProspect(
  prospectId: string,
  tenantId: string
): Promise<{
  success: boolean;
  message: string;
  messages?: {
    message1: string | null;
    message2: string | null;
    message3: string | null;
  };
}> {
  try {
    // Check AI availability
    if (!aiConfig.enabled || !openai) {
      return {
        success: false,
        message: 'AI features not configured',
      };
    }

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

    // Check if already has messages
    if (prospect.adjustedMessage1) {
      return {
        success: true,
        message: 'Prospect already has generated messages',
        messages: {
          message1: prospect.adjustedMessage1,
          message2: prospect.adjustedMessage2,
          message3: prospect.adjustedMessage3,
        },
      };
    }

    // Check if has profile analysis
    if (!prospect.profileSummary) {
      return {
        success: false,
        message: 'Prospect needs profile analysis first (Step 6)',
      };
    }

    // Generate messages
    console.log(`[Step 7] Generating messages for ${prospect.fullName}...`);
    const messages = await generateAllMessages(prospect);

    // Update prospect
    await prisma.prospect.update({
      where: { id: prospectId },
      data: {
        adjustedMessage1: messages.message1,
        adjustedMessage2: messages.message2,
        adjustedMessage3: messages.message3,
        adjustedMessage1Alt1: messages.message1Alt1,
        adjustedMessage1Alt2: messages.message1Alt2,
        adjustedMessage1Alt3: messages.message1Alt3,
        messageVariation: CURRENT_VARIATION,
        messagesGeneratedAt: new Date(),
        sentFirstMessage: false,
        sentSecondMessage: false,
        sentThirdMessage: false,
        status: 'READY_TO_SEND',
      },
    });

    // Log usage
    await logAIUsage(tenantId, 6);

    return {
      success: true,
      message: 'Messages generated successfully',
      messages: {
        message1: messages.message1,
        message2: messages.message2,
        message3: messages.message3,
      },
    };
  } catch (error: any) {
    return {
      success: false,
      message: `Message generation failed: ${error.message}`,
    };
  }
}

/**
 * Get prospects pending message generation (for dashboard/UI)
 */
export async function getProspectsPendingMessageGeneration(
  tenantId: string,
  limit: number = 50
): Promise<{
  total: number;
  prospects: Array<{
    id: string;
    fullName: string;
    headline: string | null;
    company: string | null;
    status: string;
    hasProfileAnalysis: boolean;
    enrichedAt: Date | null;
  }>;
}> {
  const [total, prospects] = await Promise.all([
    prisma.prospect.count({
      where: {
        tenantId,
        status: 'ACCEPTED_REQUEST',
        channel: 'Linkedin',
        hasReplied: false,
        profileSummary: { not: null },
        adjustedMessage1: null,
      },
    }),
    prisma.prospect.findMany({
      where: {
        tenantId,
        status: 'ACCEPTED_REQUEST',
        channel: 'Linkedin',
        hasReplied: false,
        profileSummary: { not: null },
        adjustedMessage1: null,
      },
      select: {
        id: true,
        fullName: true,
        headline: true,
        company: true,
        status: true,
        profileSummary: true,
        enrichedAt: true,
      },
      take: limit,
      orderBy: { enrichedAt: 'desc' },
    }),
  ]);

  return {
    total,
    prospects: prospects.map((p) => ({
      id: p.id,
      fullName: p.fullName,
      headline: p.headline,
      company: p.company,
      status: p.status,
      hasProfileAnalysis: !!p.profileSummary,
      enrichedAt: p.enrichedAt,
    })),
  };
}

/**
 * Get prospects ready to send messages (for sending cron/UI)
 */
export async function getProspectsReadyToSend(
  tenantId: string,
  limit: number = 50
): Promise<{
  total: number;
  prospects: Array<{
    id: string;
    fullName: string;
    company: string | null;
    status: string;
    sentFirstMessage: boolean;
    sentSecondMessage: boolean;
    sentThirdMessage: boolean;
    messagesGeneratedAt: Date | null;
  }>;
}> {
  const [total, prospects] = await Promise.all([
    prisma.prospect.count({
      where: {
        tenantId,
        status: 'READY_TO_SEND',
        adjustedMessage1: { not: null },
        sentFirstMessage: false,
      },
    }),
    prisma.prospect.findMany({
      where: {
        tenantId,
        status: 'READY_TO_SEND',
        adjustedMessage1: { not: null },
        sentFirstMessage: false,
      },
      select: {
        id: true,
        fullName: true,
        company: true,
        status: true,
        sentFirstMessage: true,
        sentSecondMessage: true,
        sentThirdMessage: true,
        messagesGeneratedAt: true,
      },
      take: limit,
      orderBy: { messagesGeneratedAt: 'desc' },
    }),
  ]);

  return { total, prospects };
}

/**
 * Helper delay function
 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

