import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { linkedinService } from '../modules/linkedin/linkedin.service.js';
import { openai, aiConfig } from '../config/openai.js';
import { 
  welcomeMessagePrompt, 
  WELCOME_MESSAGE_SYSTEM_PROMPT,
  type WelcomeMessageProspectData 
} from '../modules/ai/prompts/welcome-message.js';
import { profileAnalysisPrompt } from '../modules/ai/prompts/profile-analysis.js';
import type { ProspectStatus } from '../types/prisma.js';
import { updateDailyStats } from '../modules/linkedin/linkedin-scraping.controller.js';

/**
 * Process Accepted Connection Messages
 * 
 * This cron job handles the complete workflow for newly accepted connections:
 * 
 * 1. FIND newly accepted connections from automations with welcome messages enabled
 * 2. ANALYZE their profile using AI (if not already analyzed)
 * 3. GENERATE a personalized welcome message using:
 *    - Their profile data (headline, company, position, etc.)
 *    - AI profile analysis (pain points, interests, summary)
 *    - Custom prompt template from the automation (or default prompt)
 * 4. SEND the message via Unipile API
 * 5. UPDATE status and tracking fields
 * 
 * Schedule: Every 15 minutes
 */

// Configuration
const BATCH_SIZE = 5; // Process up to 5 prospects per run
const DELAY_BETWEEN_PROSPECTS_MS = 5000; // 5 seconds between processing each prospect
const DELAY_BEFORE_MESSAGE_MS = 3000; // 3 seconds before sending message
const MAX_RETRIES = 3;

// Track if already running
let isProcessing = false;

/**
 * Start the accepted connection message cron job
 */
export function startAcceptedConnectionMessageCron() {
  // Run every 15 minutes
  cron.schedule('*/15 * * * *', async () => {
    console.log('[Welcome Message Cron] 🎉 Starting accepted connection message processing...');
    await runAcceptedConnectionMessageProcessing();
  });

  console.log('✅ Accepted Connection Welcome Message cron job started (runs every 15 minutes)');
}

/**
 * Main processing function
 */
export async function runAcceptedConnectionMessageProcessing(): Promise<{
  processed: number;
  analyzed: number;
  messagesGenerated: number;
  messagesSent: number;
  failed: number;
  errors: string[];
}> {
  const results = {
    processed: 0,
    analyzed: 0,
    messagesGenerated: 0,
    messagesSent: 0,
    failed: 0,
    errors: [] as string[],
  };

  // Prevent concurrent runs
  if (isProcessing) {
    console.log('[Welcome Message Cron] ⚠️ Already processing, skipping this run');
    return results;
  }

  isProcessing = true;

  try {
    // Check if AI is available
    if (!aiConfig.enabled || !openai) {
      console.log('[Welcome Message Cron] ⚠️ AI features not available. Skipping.');
      results.errors.push('AI features not configured');
      isProcessing = false;
      return results;
    }

    // Find prospects to process
    const prospectsToProcess = await findProspectsForWelcomeMessage();

    if (prospectsToProcess.length === 0) {
      console.log('[Welcome Message Cron] ✅ No prospects need welcome messages');
      isProcessing = false;
      return results;
    }

    console.log(`[Welcome Message Cron] 📋 Found ${prospectsToProcess.length} prospects to process`);

    // Process each prospect
    for (const prospect of prospectsToProcess) {
      results.processed++;

      try {
        console.log(`[Welcome Message Cron] 🔄 Processing ${prospect.fullName}...`);

        // Step 1: Analyze profile if not already analyzed
        if (!prospect.profileSummary) {
          console.log(`[Welcome Message Cron] 🧠 Analyzing profile for ${prospect.fullName}...`);
          const analysis = await analyzeProfile(prospect);
          
          if (analysis) {
            results.analyzed++;
            
            // Update prospect with analysis
            await prisma.prospect.update({
              where: { id: prospect.id },
              data: {
                profileSummary: analysis.summary,
                painPoints: analysis.painPoints,
                interests: analysis.interests,
                enrichedAt: new Date(),
              },
            });

            // Refresh prospect data
            prospect.profileSummary = analysis.summary;
            prospect.painPoints = analysis.painPoints;
            prospect.interests = analysis.interests;

            console.log(`[Welcome Message Cron] ✅ Profile analyzed for ${prospect.fullName}`);
          } else {
            console.log(`[Welcome Message Cron] ⚠️ Profile analysis failed for ${prospect.fullName}, continuing anyway`);
          }

          await delay(DELAY_BETWEEN_PROSPECTS_MS);
        }

        // Step 2: Generate welcome message
        console.log(`[Welcome Message Cron] ✍️ Generating welcome message for ${prospect.fullName}...`);
        
        const customPrompt = prospect.connectionAutomation?.welcomeMessagePrompt || undefined;
        const message = await generateWelcomeMessage(prospect, customPrompt);

        if (!message) {
          console.log(`[Welcome Message Cron] ❌ Failed to generate message for ${prospect.fullName}`);
          results.failed++;
          results.errors.push(`${prospect.fullName}: Failed to generate message`);
          continue;
        }

        results.messagesGenerated++;
        console.log(`[Welcome Message Cron] ✅ Message generated for ${prospect.fullName} (${message.length} chars)`);

        // Step 3: Wait configured delay before sending
        const messageDelay = prospect.connectionAutomation?.welcomeMessageDelay || 60;
        console.log(`[Welcome Message Cron] ⏳ Waiting ${messageDelay}s before sending...`);
        await delay(Math.min(messageDelay * 1000, 300000)); // Max 5 min delay

        // Step 4: Send the message
        console.log(`[Welcome Message Cron] 📤 Sending welcome message to ${prospect.fullName}...`);
        
        const sendResult = await sendWelcomeMessage(prospect, message);

        if (sendResult.success) {
          results.messagesSent++;
          
          // Update prospect status
          await prisma.prospect.update({
            where: { id: prospect.id },
            data: {
              status: 'MESSAGE_1_SENT' as ProspectStatus,
              adjustedMessage1: message,
              sentFirstMessage: true,
              firstMessageSentAt: new Date(),
              lastMessageAt: new Date(),
              messagesSentCount: { increment: 1 },
              totalMessageCount: { increment: 1 },
            },
          });

          // Update automation stats
          if (prospect.connectionAutomationId) {
            await prisma.connectionAutomation.update({
              where: { id: prospect.connectionAutomationId },
              data: {
                welcomeMessagesSent: { increment: 1 },
              },
            });
          }

          // Track daily stats
          if (prospect.searchAutomationId) {
            await updateDailyStats(prospect.searchAutomationId, {
              firstMessagesSent: 1,
            });
          }

          console.log(`[Welcome Message Cron] ✅ Welcome message sent to ${prospect.fullName}`);
        } else {
          results.failed++;
          results.errors.push(`${prospect.fullName}: ${sendResult.error}`);
          console.log(`[Welcome Message Cron] ❌ Failed to send to ${prospect.fullName}: ${sendResult.error}`);
        }

        // Delay before processing next prospect
        await delay(DELAY_BETWEEN_PROSPECTS_MS);

      } catch (error: any) {
        console.error(`[Welcome Message Cron] ❌ Error processing ${prospect.fullName}:`, error.message);
        results.failed++;
        results.errors.push(`${prospect.fullName}: ${error.message}`);
        await delay(DELAY_BETWEEN_PROSPECTS_MS);
      }
    }

    // Log summary
    console.log(`[Welcome Message Cron] 📊 Processing complete:`, {
      processed: results.processed,
      analyzed: results.analyzed,
      messagesGenerated: results.messagesGenerated,
      messagesSent: results.messagesSent,
      failed: results.failed,
    });

    return results;

  } catch (error: any) {
    console.error('[Welcome Message Cron] ❌ Job failed:', error.message);
    results.errors.push(`Job failed: ${error.message}`);
    return results;
  } finally {
    isProcessing = false;
  }
}

/**
 * Find prospects that are ready for welcome messages
 * 
 * Criteria:
 * - Status = "ACCEPTED_REQUEST" (connection just accepted)
 * - Has attendee_id or linkedInId (can send messages)
 * - Connected to an automation with sendWelcomeMessage = true
 * - sentFirstMessage = false (haven't sent message yet)
 * - hasReplied = false (they haven't contacted us)
 */
async function findProspectsForWelcomeMessage(): Promise<any[]> {
  // First, get all automations with welcome messages enabled
  const automationsWithWelcome = await prisma.connectionAutomation.findMany({
    where: {
      sendWelcomeMessage: true,
      status: 'RUNNING',
    },
    select: {
      id: true,
      welcomeMessagePrompt: true,
      welcomeMessageDelay: true,
      useBrowserForWelcome: true,
      tenantId: true,
      linkedInAccountId: true,
    },
  });

  if (automationsWithWelcome.length === 0) {
    return [];
  }

  const automationIds = automationsWithWelcome.map(a => a.id);

  // Find prospects from these automations that need welcome messages
  const prospects = await prisma.prospect.findMany({
    where: {
      status: 'ACCEPTED_REQUEST',
      connectionAutomationId: {
        in: automationIds,
      },
      sentFirstMessage: false,
      hasReplied: false,
      // Must have a way to message them
      OR: [
        { attendeeId: { not: null } },
        { attendeeProviderId: { not: null } },
        { linkedInId: { not: null } },
        { chatId: { not: null } },
      ],
    },
    include: {
      linkedInAccount: true,
      connectionAutomation: {
        select: {
          id: true,
          welcomeMessagePrompt: true,
          welcomeMessageDelay: true,
          useBrowserForWelcome: true,
          tenantId: true,
        },
      },
    },
    orderBy: {
      connectionAcceptedAt: 'asc', // Process oldest first (FIFO)
    },
    take: BATCH_SIZE,
  });

  return prospects;
}

/**
 * Analyze a prospect's profile using AI
 */
async function analyzeProfile(prospect: any): Promise<{
  summary: string;
  painPoints: string[];
  interests: string[];
} | null> {
  try {
    const profileData = {
      firstName: prospect.firstName,
      lastName: prospect.lastName,
      fullName: prospect.fullName,
      headline: prospect.headline ?? undefined,
      location: prospect.location ?? undefined,
      company: prospect.company ?? undefined,
      position: prospect.position ?? undefined,
      summary: prospect.summary ?? undefined,
      jobDescription: prospect.jobDescription ?? undefined,
    };

    const prompt = profileAnalysisPrompt(profileData);

    const response = await openai!.chat.completions.create({
      model: aiConfig.model,
      messages: [
        {
          role: 'system',
          content: 'You are an expert sales analyst who understands B2B pain points and business challenges.',
        },
        {
          role: 'user',
          content: prompt,
        },
      ],
      temperature: 0.7,
      max_tokens: 500,
    });

    const content = response.choices[0]?.message?.content;

    if (!content) {
      return null;
    }

    // Parse the AI response
    return parseProfileAnalysis(content);

  } catch (error: any) {
    console.error(`[Welcome Message Cron] Profile analysis error:`, error.message);
    return null;
  }
}

/**
 * Parse profile analysis from AI response
 */
function parseProfileAnalysis(content: string): {
  summary: string;
  painPoints: string[];
  interests: string[];
} {
  const lines = content.split('\n').filter((line) => line.trim());

  let summary = '';
  const painPoints: string[] = [];
  const interests: string[] = [];
  let currentSection = '';

  for (const line of lines) {
    const trimmed = line.trim();

    if (trimmed.toLowerCase().includes('summary:')) {
      currentSection = 'summary';
      summary = trimmed.split(':')[1]?.trim() || '';
    } else if (trimmed.toLowerCase().includes('pain point')) {
      currentSection = 'painPoints';
    } else if (trimmed.toLowerCase().includes('interest')) {
      currentSection = 'interests';
    } else if (trimmed.startsWith('-') || trimmed.match(/^\d+\./)) {
      const item = trimmed.replace(/^[-\d.]\s*/, '').trim();
      if (currentSection === 'painPoints' && item) {
        painPoints.push(item);
      } else if (currentSection === 'interests' && item) {
        interests.push(item);
      }
    } else if (currentSection === 'summary' && trimmed) {
      summary += ' ' + trimmed;
    }
  }

  if (!summary && lines.length > 0) {
    summary = lines.slice(0, 2).join(' ');
  }

  return {
    summary: summary.trim() || 'Professional with relevant industry experience',
    painPoints: painPoints.length > 0 ? painPoints : ['Business growth challenges'],
    interests: interests.length > 0 ? interests : ['Professional development'],
  };
}

/**
 * Generate a personalized welcome message using AI
 */
async function generateWelcomeMessage(prospect: any, customPrompt?: string): Promise<string | null> {
  let lastError: Error | null = null;

  // Prepare prospect data
  const prospectData: WelcomeMessageProspectData = {
    firstName: prospect.firstName,
    lastName: prospect.lastName,
    fullName: prospect.fullName,
    headline: prospect.headline || undefined,
    company: prospect.company || undefined,
    position: prospect.position || undefined,
    location: prospect.location || undefined,
    summary: prospect.summary || undefined,
    profileSummary: prospect.profileSummary || undefined,
    painPoints: Array.isArray(prospect.painPoints) ? prospect.painPoints : 
                (prospect.painPoints ? [prospect.painPoints] : undefined),
    interests: Array.isArray(prospect.interests) ? prospect.interests :
               (prospect.interests ? [prospect.interests] : undefined),
  };

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const prompt = welcomeMessagePrompt(prospectData, customPrompt);

      const response = await openai!.chat.completions.create({
        model: aiConfig.model,
        messages: [
          {
            role: 'system',
            content: WELCOME_MESSAGE_SYSTEM_PROMPT,
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        temperature: 0.8,
        max_tokens: 300,
      });

      const content = response.choices[0]?.message?.content?.trim();

      if (!content) {
        throw new Error('No content received from AI');
      }

      return content;

    } catch (error: any) {
      lastError = error;
      console.warn(`[Welcome Message Cron] Message generation attempt ${attempt} failed:`, error.message);

      if (attempt < MAX_RETRIES) {
        await delay(1000 * attempt);
      }
    }
  }

  console.error(`[Welcome Message Cron] Failed after ${MAX_RETRIES} attempts:`, lastError?.message);
  return null;
}

/**
 * Send welcome message via LinkedIn (Unipile API)
 */
async function sendWelcomeMessage(
  prospect: any,
  message: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const attendeeId = prospect.attendeeId || prospect.attendeeProviderId || prospect.linkedInId;
    
    if (!attendeeId) {
      return { success: false, error: 'No attendee ID found for prospect' };
    }

    if (!prospect.linkedInAccount?.unipileId) {
      return { success: false, error: 'No active LinkedIn account' };
    }

    // Send message via Unipile
    await linkedinService.sendMessageToConnectedUser({
      tenantId: prospect.tenantId,
      linkedinProfileId: attendeeId,
      message: message,
    });

    return { success: true };

  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

/**
 * Manual trigger function for API endpoint
 */
export async function triggerAcceptedConnectionMessageProcessing(): Promise<{
  success: boolean;
  message: string;
  results?: {
    processed: number;
    analyzed: number;
    messagesGenerated: number;
    messagesSent: number;
    failed: number;
    errors: string[];
  };
}> {
  try {
    console.log('[Welcome Message] 🚀 Manual trigger started');
    const results = await runAcceptedConnectionMessageProcessing();

    return {
      success: true,
      message: `Processing complete: ${results.messagesSent} messages sent, ${results.failed} failed out of ${results.processed} processed`,
      results,
    };
  } catch (error: any) {
    return {
      success: false,
      message: `Processing failed: ${error.message}`,
    };
  }
}

/**
 * Get prospects pending welcome messages (for dashboard/UI)
 */
export async function getProspectsPendingWelcomeMessage(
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
    connectionAcceptedAt: Date | null;
    hasProfileAnalysis: boolean;
  }>;
}> {
  // Get automations with welcome messages enabled
  const automations = await prisma.connectionAutomation.findMany({
    where: {
      tenantId,
      sendWelcomeMessage: true,
      status: 'RUNNING',
    },
    select: { id: true },
  });

  const automationIds = automations.map(a => a.id);

  if (automationIds.length === 0) {
    return { total: 0, prospects: [] };
  }

  const [total, prospects] = await Promise.all([
    prisma.prospect.count({
      where: {
        tenantId,
        status: 'ACCEPTED_REQUEST',
        connectionAutomationId: { in: automationIds },
        sentFirstMessage: false,
        hasReplied: false,
        OR: [
          { attendeeId: { not: null } },
          { attendeeProviderId: { not: null } },
          { linkedInId: { not: null } },
        ],
      },
    }),
    prisma.prospect.findMany({
      where: {
        tenantId,
        status: 'ACCEPTED_REQUEST',
        connectionAutomationId: { in: automationIds },
        sentFirstMessage: false,
        hasReplied: false,
        OR: [
          { attendeeId: { not: null } },
          { attendeeProviderId: { not: null } },
          { linkedInId: { not: null } },
        ],
      },
      select: {
        id: true,
        fullName: true,
        headline: true,
        company: true,
        status: true,
        connectionAcceptedAt: true,
        profileSummary: true,
      },
      take: limit,
      orderBy: { connectionAcceptedAt: 'asc' },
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
      connectionAcceptedAt: p.connectionAcceptedAt,
      hasProfileAnalysis: !!p.profileSummary,
    })),
  };
}

/**
 * Get welcome message stats for an automation
 */
export async function getWelcomeMessageStats(automationId: string): Promise<{
  pendingWelcome: number;
  welcomeSent: number;
  acceptedTotal: number;
  analysisPending: number;
}> {
  const [pendingWelcome, welcomeSent, acceptedTotal, analysisPending] = await Promise.all([
    // Pending welcome messages
    prisma.prospect.count({
      where: {
        connectionAutomationId: automationId,
        status: 'ACCEPTED_REQUEST',
        sentFirstMessage: false,
      },
    }),
    // Welcome messages already sent
    prisma.prospect.count({
      where: {
        connectionAutomationId: automationId,
        sentFirstMessage: true,
      },
    }),
    // Total accepted connections
    prisma.prospect.count({
      where: {
        connectionAutomationId: automationId,
        status: {
          in: ['ACCEPTED_REQUEST', 'MESSAGE_1_SENT', 'MESSAGE_2_SENT', 'MESSAGE_3_SENT', 'REPLIED', 'CONNECTED'],
        },
      },
    }),
    // Pending profile analysis
    prisma.prospect.count({
      where: {
        connectionAutomationId: automationId,
        status: 'ACCEPTED_REQUEST',
        profileSummary: null,
      },
    }),
  ]);

  return {
    pendingWelcome,
    welcomeSent,
    acceptedTotal,
    analysisPending,
  };
}

/**
 * Helper delay function
 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

