import { prisma } from '../db/prisma/client.js';
import { messagesService } from '../modules/messages/message.service.js';
import { openai, aiConfig } from '../config/openai.js';
import { profileAnalysisPrompt } from '../modules/ai/prompts/profile-analysis.js';
import { LTFUCalculatorService, type LeadStatus } from './ltfu-calculator.service.js';
import { enqueueFollowUpSchedule } from '../queues/follow-up-scheduler.queue.js';
import { enqueueSendMessage } from '../queues/message-sender.queue.js';
import type { ProspectStatus } from '../types/prisma.js';

/**
 * Connection Message Automation Service
 * 
 * Automatically handles the complete message automation flow:
 * 1. When connection is accepted → Send AI-generated Message 1
 * 2. If they respond → Send prompt-based response messages
 * 3. If they don't respond → Follow-up sequence:
 *    - Message 1 → Message 2 (after 2 days - first follow-up)
 *    - Message 2 → Message 3 (after 7 days - second follow-up, 1 week)
 *    - After Message 3 → Either 7-day follow-up or LTFU
 * 4. LTFU Logic:
 *    - Qualified → 2 days
 *    - LTFU → 35 days
 *    - Hot Lead → 1 day
 *    - Unknown → Review (no automation)
 */

/**
 * CUTOFF DATE
 * 
 * Only connections accepted AFTER this date will receive automatic messages.
 * This prevents sending messages to previously accepted connections when the feature is enabled.
 * 
 * Set to: January 13, 2026 at 16:00 UTC
 */
const CUTOFF_DATE = new Date('2026-01-13T16:00:00.000Z');

interface MessageAutomationData {
  prospectId: string;
  tenantId: string;
  linkedInAccountId: string;
  messageId?: string; // conversation_id or messageId
  triggerType: 'CONNECTION_ACCEPTED' | 'MESSAGE_RECEIVED' | 'FOLLOW_UP_DUE';
}

export class ConnectionMessageAutomationService {
  /**
   * Process automation when connection is accepted
   */
  async handleConnectionAccepted(data: {
    prospectId: string;
    tenantId: string;
    linkedInAccountId: string;
  }) {
    console.log(`[Message Automation] Connection accepted for prospect: ${data.prospectId}`);

    const prospect = await prisma.prospect.findUnique({
      where: { id: data.prospectId },
      include: {
        linkedInAccount: true,
      },
    });

    if (!prospect) {
      throw new Error(`Prospect not found: ${data.prospectId}`);
    }

    // Check if connection was accepted before cutoff date
    if (!prospect.connectionAcceptedAt || prospect.connectionAcceptedAt < CUTOFF_DATE) {
      console.log(`[Message Automation] Connection accepted before cutoff date (${CUTOFF_DATE.toISOString()}), skipping automation for prospect ${data.prospectId}`);
      return { success: false, reason: 'Connection accepted before cutoff date' };
    }

    // Check if Message 1 has already been sent
    if (prospect.messagesSentCount > 0) {
      console.log(`[Message Automation] Message 1 already sent for prospect ${data.prospectId}`);
      return { success: false, reason: 'Message 1 already sent' };
    }

    // CRITICAL: Skip if Soul Scan message is pending review or already generated
    // This prevents duplicate messages when both systems process the same prospect
    if (prospect.reviewRequired === true) {
      console.log(`[Message Automation] Soul Scan message pending review for prospect ${data.prospectId}, skipping automation`);
      return { success: false, reason: 'Soul Scan message pending review' };
    }

    if (prospect.adjustedMessage1 !== null) {
      console.log(`[Message Automation] Soul Scan message already generated for prospect ${data.prospectId}, skipping automation`);
      return { success: false, reason: 'Soul Scan message already generated' };
    }

    if (prospect.sentFirstMessage === true || prospect.firstMessageSentAt !== null) {
      console.log(`[Message Automation] First message already sent for prospect ${data.prospectId} (via Soul Scan or other), skipping automation`);
      return { success: false, reason: 'First message already sent' };
    }

    // Step 1: Analyze profile with AI
    console.log(`[Message Automation] Analyzing profile for prospect: ${prospect.fullName}`);
    const profileAnalysis = await this.analyzeProfile(prospect);

    // Step 2: Generate AI message based on profile
    console.log(`[Message Automation] Generating AI message...`);
    const aiMessage = await this.generateAIMessage(prospect, profileAnalysis);

    // Step 3: Find conversation_id and send Message 1 using simple send API
    try {
      console.log(`[Message Automation] Finding conversation_id and sending Message 1...`);
      
      // Find conversation_id from webhooks or prospect data
      const conversationId = await this.findConversationId(
        data.tenantId,
        prospect.linkedInId || prospect.linkedInUrl || prospect.attendeeId
      );

      // If no conversation_id found, try to get it from chatId or create conversation
      let finalConversationId = conversationId || prospect.chatId;
      
      if (!finalConversationId) {
        // Try to find from recent webhook events
        const recentWebhook = await prisma.webhookEvent.findFirst({
          where: {
            source: 'UNIPILE',
            type: {
              in: ['CONNECTION_ACCEPTED', 'connection.accepted', 'new_relation'],
            },
            payload: {
              path: ['object', 'linkedin_id'],
              equals: prospect.linkedInId,
            },
          },
          orderBy: { createdAt: 'desc' },
        });

        if (recentWebhook) {
          const payload = recentWebhook.payload as any;
          finalConversationId = payload?.object?.conversation_id || 
                               payload?.object?.chat_id || 
                               payload?.conversation_id;
        }
      }

      if (!finalConversationId) {
        console.warn(`[Message Automation] No conversation_id found, will retry later`);
        // Will retry later when conversation_id is available
        return { success: false, reason: 'No conversation_id found', retry: true };
      }

      // Use simple send message API
      console.log(`[Message Automation] Sending Message 1 via /api/v1/messages/send API...`);
      await messagesService.sendMessage({
        messageId: finalConversationId,
        message: aiMessage,
        tenantId: data.tenantId,
      });

      console.log(`[Message Automation] ✅ Message 1 sent via send API`);

      // Step 5: Update prospect and schedule Message 2 (after 2 days)
      // Use updateMany with conditions to prevent race conditions if Soul Scan or other system already sent
      const message2Date = new Date();
      message2Date.setDate(message2Date.getDate() + 2);
      message2Date.setHours(9, 0, 0, 0); // 9 AM

      const updateResult = await prisma.prospect.updateMany({
        where: { 
          id: data.prospectId,
          messagesSentCount: 0, // Only update if no messages sent yet (prevents duplicate updates)
          sentFirstMessage: false, // Additional check
          firstMessageSentAt: null, // Ensure no first message was sent
        },
        data: {
          messagesSentCount: 1,
          sentFirstMessage: true,
          firstMessageSentAt: new Date(),
          lastMessageSentAt: new Date(),
          followUpStage: 'MESSAGE_1_SENT',
          nextFollowUpAt: message2Date,
          status: 'MESSAGE_1_SENT' as ProspectStatus,
        },
      });

      if (updateResult.count === 0) {
        console.warn(`[Message Automation] ⚠️ Could not update prospect ${data.prospectId} - message may have been sent by another system`);
        return { success: false, reason: 'Message already sent by another system', retry: false };
      }

      // Schedule Message 2
      await enqueueFollowUpSchedule({
        prospectId: data.prospectId,
        tenantId: data.tenantId,
        currentStage: 'MESSAGE_1_SENT',
        leadStatus: (prospect.leadStatus || 'UNQUALIFIED') as LeadStatus,
        triggeredBy: 'AUTOMATION',
      });

      console.log(`[Message Automation] ✅ Message 1 sent and Message 2 scheduled for ${message2Date.toISOString()}`);

      return {
        success: true,
        messageSent: true,
        nextFollowUpAt: message2Date,
        messageStage: 1,
      };
    } catch (error: any) {
      console.error(`[Message Automation] ❌ Failed to send Message 1:`, error.message);
      console.error(`[Message Automation] Error stack:`, error.stack);
      
      // Message will be regenerated on retry by cron job
      console.log(`[Message Automation] Will retry sending message later`);

      // Don't throw - let cron job retry later
      return { 
        success: false, 
        reason: `Failed to send: ${error.message}`, 
        retry: true,
        error: error.message,
      };
    }
  }

  /**
   * Handle when prospect responds to a message
   */
  async handleMessageReceived(data: {
    prospectId: string;
    tenantId: string;
    messageContent: string;
    conversationId: string;
  }) {
    console.log(`[Message Automation] Message received from prospect: ${data.prospectId}`);

    const prospect = await prisma.prospect.findUnique({
      where: { id: data.prospectId },
    });

    if (!prospect) {
      throw new Error(`Prospect not found: ${data.prospectId}`);
    }

    // Update prospect as replied
    await prisma.prospect.update({
      where: { id: data.prospectId },
      data: {
        hasReplied: true,
        messagesReceivedCount: (prospect.messagesReceivedCount || 0) + 1,
        lastContactedByProspectAt: new Date(),
        followUpStage: 'REPLIED',
      },
    });

    // Generate profile analysis for context
    const profileAnalysis = await this.analyzeProfile(prospect);

    // Generate prompt-based response
    const responseMessage = await this.generateResponseMessage(
      prospect,
      data.messageContent,
      profileAnalysis
    );

    // Send response
    try {
      await messagesService.sendMessage({
        messageId: data.conversationId,
        message: responseMessage,
        tenantId: data.tenantId,
      });

      console.log(`[Message Automation] ✅ Response sent to prospect ${data.prospectId}`);

      return {
        success: true,
        messageSent: true,
        message: responseMessage,
      };
    } catch (error: any) {
      console.error(`[Message Automation] ❌ Failed to send response:`, error.message);
      throw error;
    }
  }

  /**
   * Process follow-up message (Message 2 or 3)
   */
  async processFollowUp(data: {
    prospectId: string;
    tenantId: string;
    currentStage: 'MESSAGE_1_SENT' | 'MESSAGE_2_SENT' | 'MESSAGE_3_SENT';
  }) {
    console.log(`[Message Automation] Processing follow-up for prospect: ${data.prospectId}, stage: ${data.currentStage}`);

    const prospect = await prisma.prospect.findUnique({
      where: { id: data.prospectId },
    });

    if (!prospect) {
      throw new Error(`Prospect not found: ${data.prospectId}`);
    }

    // Check if they replied (stop automation if replied)
    if (prospect.hasReplied) {
      console.log(`[Message Automation] Prospect replied, stopping automation`);
      return { success: false, reason: 'Prospect replied' };
    }

    // Determine next message stage
    let nextStage: 2 | 3 | 'LTFU' = 2;
    let delayDays = 2; // Message 1 → 2: 2 days

    if (data.currentStage === 'MESSAGE_1_SENT') {
      nextStage = 2;
      delayDays = 2; // First follow-up after 2 days
    } else if (data.currentStage === 'MESSAGE_2_SENT') {
      nextStage = 3;
      delayDays = 7; // Second follow-up after 7 days (1 week)
    } else if (data.currentStage === 'MESSAGE_3_SENT') {
      // After Message 3, decide: 7-day follow-up or LTFU
      const leadStatus = (prospect.leadStatus || 'UNQUALIFIED') as LeadStatus;
      
      if (leadStatus === 'UNQUALIFIED' || leadStatus === 'REVIEW') {
        // Flag for review
        await prisma.prospect.update({
          where: { id: data.prospectId },
          data: {
            followUpStage: 'MANUAL_REVIEW',
            reviewRequired: true,
          },
        });
        return { success: false, reason: 'Needs manual review', reviewRequired: true };
      }

      // Apply LTFU logic
      nextStage = 'LTFU';
      const ltfuCalc = LTFUCalculatorService.calculateLTFU(leadStatus);
      
      if (!ltfuCalc.canAutoSend) {
        await prisma.prospect.update({
          where: { id: data.prospectId },
          data: {
            followUpStage: 'MANUAL_REVIEW',
            reviewRequired: true,
          },
        });
        return { success: false, reason: ltfuCalc.reason, reviewRequired: true };
      }

      delayDays = Math.round(ltfuCalc.delayMs / (24 * 60 * 60 * 1000));
    }

    // Generate profile analysis for context
    const profileAnalysis = await this.analyzeProfile(prospect);

    // Generate follow-up message
    const followUpMessage = await this.generateFollowUpMessage(
      prospect,
      nextStage,
      profileAnalysis
    );

    // Find conversation_id
    let conversationId = await this.findConversationId(
      data.tenantId,
      prospect.linkedInId || prospect.linkedInUrl || prospect.attendeeId
    );

    // Fallback to prospect's stored chatId
    if (!conversationId && prospect.chatId) {
      conversationId = prospect.chatId;
      console.log(`[Message Automation] Using stored chatId: ${conversationId}`);
    }

    if (!conversationId) {
      console.warn(`[Message Automation] No conversation_id found for follow-up`);
      // Will retry later when conversation_id is available
      return { success: false, reason: 'No conversation_id found', retry: true };
    }

    // Send follow-up message using simple send API
    try {
      console.log(`[Message Automation] Sending follow-up via /api/v1/messages/send API...`);
      await messagesService.sendMessage({
        messageId: conversationId,
        message: followUpMessage,
        tenantId: data.tenantId,
      });

      // Calculate next follow-up date
      const nextFollowUpDate = new Date();
      if (nextStage === 'LTFU') {
        const ltfuCalc = LTFUCalculatorService.calculateLTFU((prospect.leadStatus || 'UNQUALIFIED') as LeadStatus);
        nextFollowUpDate.setTime(ltfuCalc.nextFollowUpAt.getTime());
      } else {
        nextFollowUpDate.setDate(nextFollowUpDate.getDate() + delayDays);
        nextFollowUpDate.setHours(9, 0, 0, 0);
      }

      // Update prospect
      const updateData: any = {
        messagesSentCount: prospect.messagesSentCount + 1,
        lastMessageSentAt: new Date(),
        nextFollowUpAt: nextFollowUpDate,
      };

      if (nextStage === 2) {
        updateData.followUpStage = 'MESSAGE_2_SENT';
      } else if (nextStage === 3) {
        updateData.followUpStage = 'MESSAGE_3_SENT';
      } else if (nextStage === 'LTFU') {
        updateData.followUpStage = 'LTFU_ACTIVE';
      }

      await prisma.prospect.update({
        where: { id: data.prospectId },
        data: updateData,
      });

      // Schedule next follow-up
      if (nextStage !== 'LTFU' || (prospect.leadStatus && ['HOT_LEAD', 'QUALIFIED', 'LTFU'].includes(prospect.leadStatus))) {
        await enqueueFollowUpSchedule({
          prospectId: data.prospectId,
          tenantId: data.tenantId,
          currentStage: updateData.followUpStage,
          leadStatus: (prospect.leadStatus || 'UNQUALIFIED') as LeadStatus,
          triggeredBy: 'AUTOMATION',
        });
      }

      console.log(`[Message Automation] ✅ Follow-up sent (Stage ${nextStage}), next follow-up: ${nextFollowUpDate.toISOString()}`);

      return {
        success: true,
        messageSent: true,
        messageStage: nextStage,
        nextFollowUpAt: nextFollowUpDate,
      };
    } catch (error: any) {
      console.error(`[Message Automation] ❌ Failed to send follow-up:`, error.message);
      throw error;
    }
  }

  /**
   * Analyze prospect profile with AI
   */
  private async analyzeProfile(prospect: any): Promise<any> {
    if (!aiConfig.enabled || !openai) {
      console.warn('[Message Automation] AI not available, using basic analysis');
      return {
        tone: 'professional',
        keyPoints: [prospect.headline || 'Professional'],
        summary: prospect.headline || 'No summary available',
      };
    }

    try {
      const prompt = profileAnalysisPrompt({
        firstName: prospect.firstName || '',
        lastName: prospect.lastName || '',
        fullName: prospect.fullName || '',
        headline: prospect.headline || '',
        summary: prospect.summary || '',
        company: prospect.company || '',
        position: prospect.position || '',
      });

      const response = await openai.chat.completions.create({
        model: aiConfig.model || 'gpt-4',
        messages: [
          { role: 'system', content: 'You are a professional LinkedIn profile analyzer.' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.7,
        max_tokens: 500,
      });

      const analysis = response.choices[0]?.message?.content || '';
      
      // Parse analysis (simplified - you might want more sophisticated parsing)
      return {
        raw: analysis,
        tone: this.extractTone(analysis),
        keyPoints: this.extractKeyPoints(analysis),
        summary: analysis.substring(0, 200),
      };
    } catch (error: any) {
      console.error('[Message Automation] AI analysis error:', error.message);
      return {
        tone: 'professional',
        keyPoints: [prospect.headline || 'Professional'],
        summary: prospect.headline || 'No summary available',
      };
    }
  }

  /**
   * Generate AI message based on profile analysis
   */
  private async generateAIMessage(prospect: any, profileAnalysis: any): Promise<string> {
    if (!aiConfig.enabled || !openai) {
      // Fallback message
      return `Hi ${prospect.firstName || prospect.fullName}, thanks for connecting! I'd love to learn more about your work at ${prospect.company || 'your company'}. What's the most exciting project you're working on right now?`;
    }

    try {
      const prompt = `Generate a personalized, warm, and professional LinkedIn message for a newly accepted connection.

Prospect Information:
- Name: ${prospect.fullName}
- Headline: ${prospect.headline || 'Not provided'}
- Company: ${prospect.company || 'Not provided'}
- Position: ${prospect.position || 'Not provided'}

Profile Analysis:
- Tone: ${profileAnalysis.tone}
- Key Points: ${profileAnalysis.keyPoints?.join(', ') || 'None'}
- Summary: ${profileAnalysis.summary}

Requirements:
1. Keep it under 150 words
2. Be warm and personal, not salesy
3. Reference something specific from their profile
4. Ask an engaging question
5. Make it feel authentic and human

Generate the message:`;

      const response = await openai.chat.completions.create({
        model: aiConfig.model || 'gpt-4',
        messages: [
          { role: 'system', content: 'You are a professional LinkedIn messaging assistant. Generate warm, authentic messages that build genuine connections.' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.8,
        max_tokens: 200,
      });

      return response.choices[0]?.message?.content?.trim() || this.getFallbackMessage(prospect);
    } catch (error: any) {
      console.error('[Message Automation] AI message generation error:', error.message);
      return this.getFallbackMessage(prospect);
    }
  }

  /**
   * Generate response message when prospect replies
   */
  private async generateResponseMessage(prospect: any, receivedMessage: string, profileAnalysis: any): Promise<string> {
    if (!aiConfig.enabled || !openai) {
      return `Thanks for your response! I'd love to continue the conversation. ${this.getFallbackMessage(prospect)}`;
    }

    try {
      const prompt = `Generate a thoughtful, engaging response to a LinkedIn message.

Prospect: ${prospect.fullName}
Their Message: "${receivedMessage}"

Profile Context:
- Headline: ${prospect.headline || 'Not provided'}
- Company: ${prospect.company || 'Not provided'}

Requirements:
1. Acknowledge their message
2. Be conversational and authentic
3. Ask a follow-up question
4. Keep it under 100 words

Generate the response:`;

      const response = await openai.chat.completions.create({
        model: aiConfig.model || 'gpt-4',
        messages: [
          { role: 'system', content: 'You are a professional LinkedIn messaging assistant. Generate authentic, engaging responses.' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.8,
        max_tokens: 150,
      });

      return response.choices[0]?.message?.content?.trim() || `Thanks for your response! I'd love to continue the conversation.`;
    } catch (error: any) {
      console.error('[Message Automation] AI response generation error:', error.message);
      return `Thanks for your response! I'd love to continue the conversation.`;
    }
  }

  /**
   * Generate follow-up message
   */
  private async generateFollowUpMessage(prospect: any, stage: 2 | 3 | 'LTFU', profileAnalysis: any): Promise<string> {
    if (!aiConfig.enabled || !openai) {
      return this.getFollowUpFallback(prospect, stage);
    }

    try {
      const stageDescription = stage === 2 ? 'second follow-up' : stage === 3 ? 'third follow-up' : 'long-term follow-up';
      
      const prompt = `Generate a ${stageDescription} message for a LinkedIn connection.

Prospect: ${prospect.fullName}
Previous Messages Sent: ${prospect.messagesSentCount}
Stage: ${stage}

Requirements:
1. Be friendly and not pushy
2. Reference previous conversation if applicable
3. Provide value or ask an engaging question
4. Keep it under 120 words
5. For LTFU, be more casual and check-in style

Generate the message:`;

      const response = await openai.chat.completions.create({
        model: aiConfig.model || 'gpt-4',
        messages: [
          { role: 'system', content: 'You are a professional LinkedIn messaging assistant. Generate thoughtful follow-up messages.' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.8,
        max_tokens: 150,
      });

      return response.choices[0]?.message?.content?.trim() || this.getFollowUpFallback(prospect, stage);
    } catch (error: any) {
      console.error('[Message Automation] AI follow-up generation error:', error.message);
      return this.getFollowUpFallback(prospect, stage);
    }
  }

  /**
   * Find conversation_id for a prospect
   * Tries multiple methods to find the conversation_id
   */
  private async findConversationId(tenantId: string, linkedInIdentifier: string | null | undefined): Promise<string | null> {
    if (!linkedInIdentifier) return null;

    try {
      // Method 1: Try to find from webhook events (message events)
      const messageWebhooks = await prisma.webhookEvent.findMany({
        where: {
          source: 'UNIPILE',
          type: {
            in: ['message.received', 'MESSAGE_RECEIVED', 'message.sent', 'MESSAGE_SENT', 'conversation.created', 'CONVERSATION_CREATED'],
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 500,
      });

      for (const webhook of messageWebhooks) {
        const payload = webhook.payload as any;
        const object = payload?.object || payload?.data || payload;
        
        // Check if this webhook is for our prospect
        const attendees = object?.attendees || payload?.attendees || [];
        const matches = attendees.some((a: any) => 
          a?.attendee_provider_id === linkedInIdentifier ||
          a?.attendee_id === linkedInIdentifier ||
          a?.id === linkedInIdentifier ||
          (linkedInIdentifier.includes('/in/') && a?.attendee_profile_url?.includes(linkedInIdentifier))
        );

        if (matches) {
          const conversationId = object?.conversation_id || 
                                payload?.conversation_id || 
                                object?.chat_id || 
                                payload?.chat_id ||
                                object?.thread_id ||
                                payload?.thread_id;
          if (conversationId) {
            console.log(`[Message Automation] Found conversation_id from webhook: ${conversationId}`);
            return conversationId;
          }
        }
      }

      // Method 2: Try to find from connection accepted webhooks
      const connectionWebhooks = await prisma.webhookEvent.findMany({
        where: {
          source: 'UNIPILE',
          type: {
            in: ['CONNECTION_ACCEPTED', 'connection.accepted', 'new_relation'],
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
      });

      for (const webhook of connectionWebhooks) {
        const payload = webhook.payload as any;
        const object = payload?.object || payload?.data || payload;
        
        const matches = 
          object?.linkedin_id === linkedInIdentifier ||
          object?.urn_id === linkedInIdentifier ||
          object?.id === linkedInIdentifier ||
          object?.public_identifier === linkedInIdentifier ||
          (linkedInIdentifier.includes('/in/') && object?.profile_url?.includes(linkedInIdentifier));

        if (matches) {
          const conversationId = object?.conversation_id || 
                                payload?.conversation_id || 
                                object?.chat_id;
          if (conversationId) {
            console.log(`[Message Automation] Found conversation_id from connection webhook: ${conversationId}`);
            return conversationId;
          }
        }
      }

      // Method 3: Check if prospect has chatId stored
      const prospectWithChat = await prisma.prospect.findFirst({
        where: {
          OR: [
            { linkedInId: linkedInIdentifier },
            { linkedInUrl: { contains: linkedInIdentifier } },
            { attendeeId: linkedInIdentifier },
          ],
        },
        select: { chatId: true },
      });

      if (prospectWithChat?.chatId) {
        console.log(`[Message Automation] Found chatId from prospect record: ${prospectWithChat.chatId}`);
        return prospectWithChat.chatId;
      }

      console.log(`[Message Automation] No conversation_id found for identifier: ${linkedInIdentifier}`);
      return null;
    } catch (error: any) {
      console.error('[Message Automation] Error finding conversation_id:', error.message);
      return null;
    }
  }

  /**
   * Helper: Extract tone from analysis
   */
  private extractTone(analysis: string): string {
    const lower = analysis.toLowerCase();
    if (lower.includes('casual') || lower.includes('friendly')) return 'casual';
    if (lower.includes('formal') || lower.includes('professional')) return 'formal';
    if (lower.includes('enthusiastic') || lower.includes('energetic')) return 'enthusiastic';
    return 'professional';
  }

  /**
   * Helper: Extract key points from analysis
   */
  private extractKeyPoints(analysis: string): string[] {
    const sentences = analysis.split(/[.!?]/).filter(s => s.trim().length > 20);
    return sentences.slice(0, 3).map(s => s.trim());
  }

  /**
   * Fallback message generator
   */
  private getFallbackMessage(prospect: any): string {
    return `Hi ${prospect.firstName || prospect.fullName}, thanks for connecting! I'd love to learn more about your work${prospect.company ? ` at ${prospect.company}` : ''}. What's the most exciting project you're working on right now?`;
  }

  /**
   * Fallback follow-up message
   */
  private getFollowUpFallback(prospect: any, stage: 2 | 3 | 'LTFU'): string {
    if (stage === 2) {
      return `Hi ${prospect.firstName || prospect.fullName}, just wanted to follow up on my previous message. I'd love to hear your thoughts!`;
    } else if (stage === 3) {
      return `Hi ${prospect.firstName || prospect.fullName}, I wanted to check in one more time. Would love to connect and see if there's a way we could help each other!`;
    } else {
      return `Hi ${prospect.firstName || prospect.fullName}, hope you're doing well! Just wanted to check in and see how things are going.`;
    }
  }
}

export const connectionMessageAutomationService = new ConnectionMessageAutomationService();
