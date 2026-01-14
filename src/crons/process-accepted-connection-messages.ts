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
 * Soul Scan Auto-Message System
 * 
 * Automatically sends personalized, soulful welcome messages to NEWLY accepted connections.
 * 
 * IMPORTANT: Only processes connections accepted AFTER the cutoff date.
 * Previous connections are NOT processed automatically.
 * 
 * For each new connection, the system:
 * 1. FINDS accepted connections that haven't received a message yet (after cutoff date)
 * 2. SOUL SCANS their profile (analyzes tone, worldview, brilliance, essence)
 * 3. GENERATES a poetic, pitch-free message that creates emotional resonance
 * 4. SENDS the message via LinkedIn API
 * 5. UPDATES status and tracking
 * 
 * The Soul Scan message is designed to:
 * - Mirror their communication style
 * - Reflect their brilliance, not their résumé
 * - Create emotional gravity without selling
 * - Make them feel deeply seen and understood
 * 
 * Schedule: Every 15 minutes
 */

// Configuration
const BATCH_SIZE = 5; // Process up to 5 prospects per run (for safety)
const DELAY_BETWEEN_PROSPECTS_MS = 8000; // 8 seconds between processing each prospect (human-like)
const DELAY_BEFORE_MESSAGE_MS = 3000; // 3 seconds before sending message
const MAX_RETRIES = 3;

/**
 * SOUL SCAN CUTOFF DATE
 * 
 * Only connections accepted AFTER this date will receive automatic Soul Scan messages.
 * This prevents sending messages to previously accepted connections when the feature is enabled.
 * 
 * Set to: January 13, 2026 at 16:00 UTC (now)
 */
const SOUL_SCAN_CUTOFF_DATE = new Date('2026-01-13T16:00:00.000Z');

// Track if already running
let isProcessing = false;

/**
 * Start the Soul Scan auto-message cron job
 */
export function startAcceptedConnectionMessageCron() {
  // Run every 15 minutes
  cron.schedule('*/15 * * * *', async () => {
    console.log('[Soul Scan] 🔮 Starting Soul Scan message processing...');
    await runAcceptedConnectionMessageProcessing();
  });

  console.log('✅ Soul Scan Auto-Message cron started (runs every 15 minutes)');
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
    console.log('[Soul Scan] ⚠️ Already processing, skipping this run');
    return results;
  }

  isProcessing = true;

  try {
    // Check if AI is available
    if (!aiConfig.enabled || !openai) {
      console.log('[Soul Scan] ⚠️ AI features not available. Skipping.');
      results.errors.push('AI features not configured');
      isProcessing = false;
      return results;
    }

    // Find newly accepted connections to process
    const prospectsToProcess = await findProspectsForWelcomeMessage();

    if (prospectsToProcess.length === 0) {
      console.log('[Soul Scan] ✅ No new connections need Soul Scan messages');
      isProcessing = false;
      return results;
    }

    console.log(`[Soul Scan] 🔮 Found ${prospectsToProcess.length} new connections to Soul Scan`);

    // Process each new connection
    for (const prospect of prospectsToProcess) {
      results.processed++;

      try {
        console.log(`[Soul Scan] 🔄 Processing ${prospect.fullName}...`);

        // Step 1: Soul Scan - Analyze profile if not already analyzed
        if (!prospect.profileSummary) {
          console.log(`[Soul Scan] 🧠 Performing Soul Scan for ${prospect.fullName}...`);
          const analysis = await analyzeProfile(prospect);
          
          if (analysis) {
            results.analyzed++;
            
            // Build comprehensive profile summary including Soul Scan insights
            let fullSummary = analysis.summary;
            if (analysis.tone) fullSummary += `\n\nTone: ${analysis.tone}`;
            if (analysis.worldview) fullSummary += `\n\nWorldview: ${analysis.worldview}`;
            if (analysis.brilliance) fullSummary += `\n\nBrilliance: ${analysis.brilliance}`;
            if (analysis.soulHook) fullSummary += `\n\nSoul Hook: ${analysis.soulHook}`;
            
            // Update prospect with Soul Scan analysis
            await prisma.prospect.update({
              where: { id: prospect.id },
              data: {
                profileSummary: fullSummary,
                painPoints: analysis.painPoints,
                interests: analysis.interests,
                enrichedAt: new Date(),
              },
            });

            // Refresh prospect data
            prospect.profileSummary = fullSummary;
            prospect.painPoints = analysis.painPoints;
            prospect.interests = analysis.interests;

            console.log(`[Soul Scan] ✅ Soul Scan complete for ${prospect.fullName}`);
            if (analysis.tone) console.log(`   Tone: ${analysis.tone}`);
            if (analysis.soulHook) console.log(`   Soul Hook: "${analysis.soulHook}"`);
          } else {
            console.log(`[Soul Scan] ⚠️ Soul Scan failed for ${prospect.fullName}, continuing anyway`);
          }

          await delay(DELAY_BETWEEN_PROSPECTS_MS);
        }

        // Step 2: Generate Soul Scan message
        console.log(`[Soul Scan] ✍️ Crafting soulful message for ${prospect.fullName}...`);
        
        const customPrompt = prospect.connectionAutomation?.welcomeMessagePrompt || undefined;
        const message = await generateWelcomeMessage(prospect, customPrompt);

        if (!message) {
          console.log(`[Soul Scan] ❌ Failed to craft message for ${prospect.fullName}`);
          results.failed++;
          results.errors.push(`${prospect.fullName}: Failed to generate message`);
          continue;
        }

        results.messagesGenerated++;
        console.log(`[Soul Scan] ✅ Message crafted for ${prospect.fullName} (${message.length} chars)`);

        // Step 3: Wait before sending (human-like timing)
        const messageDelay = prospect.connectionAutomation?.welcomeMessageDelay || 30;
        console.log(`[Soul Scan] ⏳ Waiting ${messageDelay}s before sending...`);
        await delay(Math.min(messageDelay * 1000, 300000)); // Max 5 min delay

        // Step 4: Send the Soul Scan message
        console.log(`[Soul Scan] 📤 Sending to ${prospect.fullName}...`);
        
        const sendResult = await sendWelcomeMessage(prospect, message);

        if (sendResult.success) {
          results.messagesSent++;
          
          // Update prospect status - use updateMany with id to prevent race conditions
          const updateResult = await prisma.prospect.updateMany({
            where: { 
              id: prospect.id,
              sentFirstMessage: false, // Only update if not already sent (prevents duplicate sends)
              firstMessageSentAt: null, // Additional check
            },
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
          
          if (updateResult.count === 0) {
            console.log(`[Soul Scan] ⚠️ Prospect ${prospect.fullName} was already updated (duplicate send prevented)`);
          }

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

          console.log(`[Soul Scan] ✅ Message sent to ${prospect.fullName} 💫`);
        } else {
          results.failed++;
          results.errors.push(`${prospect.fullName}: ${sendResult.error}`);
          
          // If they're not actually connected, mark them so we don't retry forever
          if (sendResult.notConnected) {
            console.log(`[Soul Scan] ⚠️ ${prospect.fullName} is NOT actually connected - marking as CONNECTION_PENDING`);
            await prisma.prospect.update({
              where: { id: prospect.id },
              data: {
                status: 'CONNECTION_PENDING' as ProspectStatus, // Revert to pending - connection was a false positive
                getRequest: 'Not actually connected - sync false positive',
              },
            });
          }
          
          console.log(`[Soul Scan] ❌ Failed to send to ${prospect.fullName}: ${sendResult.error}`);
        }

        // Delay before processing next connection
        await delay(DELAY_BETWEEN_PROSPECTS_MS);

      } catch (error: any) {
        console.error(`[Soul Scan] ❌ Error processing ${prospect.fullName}:`, error.message);
        results.failed++;
        results.errors.push(`${prospect.fullName}: ${error.message}`);
        await delay(DELAY_BETWEEN_PROSPECTS_MS);
      }
    }

    // Log summary
    console.log(`[Soul Scan] 📊 Run complete:`, {
      processed: results.processed,
      soulScanned: results.analyzed,
      messagesCrafted: results.messagesGenerated,
      messagesSent: results.messagesSent,
      failed: results.failed,
    });

    return results;

  } catch (error: any) {
    console.error('[Soul Scan] ❌ Job failed:', error.message);
    results.errors.push(`Job failed: ${error.message}`);
    return results;
  } finally {
    isProcessing = false;
  }
}

/**
 * Find prospects that are ready for Soul Scan welcome messages
 * 
 * Criteria:
 * - Status = "ACCEPTED_REQUEST" (connection just accepted)
 * - connectionAcceptedAt >= SOUL_SCAN_CUTOFF_DATE (only NEW connections)
 * - Has attendee_id or linkedInId (can send messages)
 * - sentFirstMessage = false (haven't sent message yet)
 * - hasReplied = false (they haven't contacted us)
 * - Has a linked LinkedIn account that's active
 * 
 * NOTE: Only processes connections accepted AFTER the cutoff date.
 * Previously accepted connections are NOT processed automatically.
 */
async function findProspectsForWelcomeMessage(): Promise<any[]> {
  // Find ONLY NEW accepted prospects (after cutoff date) that need welcome messages
  const prospects = await prisma.prospect.findMany({
    where: {
      status: 'ACCEPTED_REQUEST',
      sentFirstMessage: false,
      hasReplied: false,
      // IMPORTANT: Only process connections accepted AFTER the cutoff date
      connectionAcceptedAt: {
        gte: SOUL_SCAN_CUTOFF_DATE,
      },
      // CRITICAL: Check that firstMessageSentAt is null to prevent duplicate sends
      firstMessageSentAt: null,
      // Must have a linked LinkedIn account
      linkedInAccountId: { not: null },
      // Must have a way to message them
      OR: [
        { attendeeId: { not: null } },
        { attendeeProviderId: { not: null } },
        { linkedInId: { not: null } },
        { chatId: { not: null } },
      ],
    },
    include: {
      linkedInAccount: {
        where: {
          isActive: true,
          status: 'OK',
        },
      },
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

  // Filter to only those with active LinkedIn accounts
  return prospects.filter(p => p.linkedInAccount !== null);
}

/**
 * Analyze a prospect's profile using AI
 */
async function analyzeProfile(prospect: any): Promise<{
  summary: string;
  painPoints: string[];
  interests: string[];
  tone?: string;
  worldview?: string;
  brilliance?: string;
  soulHook?: string;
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
    console.error(`[Soul Scan] Profile analysis error:`, error.message);
    return null;
  }
}

/**
 * Parse Soul Scan profile analysis from AI response
 * Extracts tone, worldview, brilliance, and soul hook in addition to standard fields
 */
function parseProfileAnalysis(content: string): {
  summary: string;
  painPoints: string[];
  interests: string[];
  tone?: string;
  worldview?: string;
  brilliance?: string;
  soulHook?: string;
} {
  const lines = content.split('\n').filter((line) => line.trim());

  let summary = '';
  let tone = '';
  let worldview = '';
  let brilliance = '';
  let soulHook = '';
  const painPoints: string[] = [];
  const interests: string[] = [];
  let currentSection = '';

  for (const line of lines) {
    const trimmed = line.trim();
    const lowerTrimmed = trimmed.toLowerCase();

    // Detect section headers
    if (lowerTrimmed.includes('summary:')) {
      currentSection = 'summary';
      summary = trimmed.split(':').slice(1).join(':').trim() || '';
    } else if (lowerTrimmed.includes('tone:')) {
      currentSection = 'tone';
      tone = trimmed.split(':').slice(1).join(':').trim() || '';
    } else if (lowerTrimmed.includes('worldview:')) {
      currentSection = 'worldview';
      worldview = trimmed.split(':').slice(1).join(':').trim() || '';
    } else if (lowerTrimmed.includes('brilliance:')) {
      currentSection = 'brilliance';
      brilliance = trimmed.split(':').slice(1).join(':').trim() || '';
    } else if (lowerTrimmed.includes('soul hook:')) {
      currentSection = 'soulHook';
      soulHook = trimmed.split(':').slice(1).join(':').trim() || '';
    } else if (lowerTrimmed.includes('pain point')) {
      currentSection = 'painPoints';
    } else if (lowerTrimmed.includes('interest')) {
      currentSection = 'interests';
    } else if (trimmed.startsWith('-') || trimmed.match(/^\d+\./)) {
      const item = trimmed.replace(/^[-\d.]\s*/, '').trim();
      if (currentSection === 'painPoints' && item) {
        painPoints.push(item);
      } else if (currentSection === 'interests' && item) {
        interests.push(item);
      }
    } else if (currentSection === 'summary' && trimmed && !trimmed.includes(':')) {
      summary += ' ' + trimmed;
    } else if (currentSection === 'tone' && trimmed && !trimmed.includes(':')) {
      tone += ' ' + trimmed;
    } else if (currentSection === 'worldview' && trimmed && !trimmed.includes(':')) {
      worldview += ' ' + trimmed;
    } else if (currentSection === 'brilliance' && trimmed && !trimmed.includes(':')) {
      brilliance += ' ' + trimmed;
    } else if (currentSection === 'soulHook' && trimmed && !trimmed.includes(':')) {
      soulHook += ' ' + trimmed;
    }
  }

  // Fallback if no summary found
  if (!summary && lines.length > 0) {
    summary = lines.slice(0, 2).join(' ');
  }

  return {
    summary: summary.trim() || 'A thoughtful professional with unique perspective',
    painPoints: painPoints.length > 0 ? painPoints : ['Growth and scaling challenges'],
    interests: interests.length > 0 ? interests : ['Making meaningful impact'],
    tone: tone.trim() || undefined,
    worldview: worldview.trim() || undefined,
    brilliance: brilliance.trim() || undefined,
    soulHook: soulHook.trim() || undefined,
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
      console.warn(`[Soul Scan] Message crafting attempt ${attempt} failed:`, error.message);

      if (attempt < MAX_RETRIES) {
        await delay(1000 * attempt);
      }
    }
  }

  console.error(`[Soul Scan] Failed after ${MAX_RETRIES} attempts:`, lastError?.message);
  return null;
}

/**
 * Send welcome message via LinkedIn (Unipile API)
 */
async function sendWelcomeMessage(
  prospect: any,
  message: string
): Promise<{ success: boolean; error?: string; notConnected?: boolean }> {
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
    // Check if this is a "not connected" error - mark specially so we don't retry forever
    const errorMessage = error.message || '';
    const isNotConnected = errorMessage.includes('not to be first degree') || 
                           errorMessage.includes('no_connection_with_recipient') ||
                           errorMessage.includes('422');
    
    return { 
      success: false, 
      error: error.message,
      notConnected: isNotConnected,
    };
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
    console.log('[Soul Scan] 🚀 Manual Soul Scan triggered');
    const results = await runAcceptedConnectionMessageProcessing();

    return {
      success: true,
      message: `Soul Scan complete: ${results.messagesSent} soulful messages sent, ${results.failed} failed out of ${results.processed} connections processed`,
      results,
    };
  } catch (error: any) {
    return {
      success: false,
      message: `Soul Scan failed: ${error.message}`,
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

