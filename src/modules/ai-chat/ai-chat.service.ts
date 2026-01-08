import { prisma } from '../../db/prisma/client.js';
import { linkedinService } from '../linkedin/linkedin.service.js';
import { unipileConfig } from '../../config/unipile.js';
import axios from 'axios';
import { aiService } from '../ai/ai.service.js';

interface CreateAIChatOptions {
  prospectId: string;
  tenantId: string;
  linkedInAccountId: string;
  initialPrompt?: string;
  followUpDays?: number[]; // [3, 5, 7]
}

interface SendFollowUpOptions {
  chatId: string;
  tenantId: string;
}

interface SendMeetingLinkOptions {
  chatId: string;
  tenantId: string;
  meetingLink: string;
}

class AIChatService {
  /**
   * Create an AI chat when connection is accepted
   */
  async createAIChat(options: CreateAIChatOptions) {
    const { prospectId, tenantId, linkedInAccountId, initialPrompt, followUpDays } = options;

    // Verify prospect exists and is connected
    const prospect = await prisma.prospect.findUnique({
      where: { id: prospectId },
    });

    if (!prospect) {
      throw new Error(`Prospect ${prospectId} not found`);
    }

    if (prospect.status !== 'CONNECTED') {
      console.warn(`[AIChat] Prospect ${prospectId} status is ${prospect.status}, not CONNECTED. Cannot create AI chat.`);
      throw new Error(`Prospect status is ${prospect.status}, must be CONNECTED to create AI chat`);
    }

    // Check if chat already exists
    const existingChat = await prisma.aIChat.findFirst({
      where: {
        prospectId,
        tenantId,
        status: 'ACTIVE',
      },
    });

    if (existingChat) {
      console.log(`[AIChat] Chat already exists for prospect ${prospectId}`);
      // If initial message wasn't sent, try to send it
      if (!existingChat.initialMessageSentAt) {
        console.log(`[AIChat] Existing chat found but initial message not sent, attempting to send...`);
        try {
          await this.sendInitialMessage(existingChat.id, tenantId);
        } catch (error: any) {
          console.error(`[AIChat] Failed to send initial message for existing chat:`, error.message);
        }
      }
      return existingChat;
    }

    // Generate AI message if no custom prompt provided
    // (prospect is already fetched above)
    let finalPrompt = initialPrompt;
    if (!finalPrompt && prospect) {
      try {
        finalPrompt = await aiService.generateMessage(
          {
            sequence: 1,
            prospectData: {
              firstName: prospect.firstName,
              lastName: prospect.lastName,
              fullName: prospect.fullName,
              headline: prospect.headline || undefined,
              location: prospect.location || undefined,
              company: prospect.company || undefined,
              position: prospect.position || undefined,
            },
            tone: 'FRIENDLY',
          },
          tenantId,
        );
        console.log(`[AIChat] Generated AI message for prospect ${prospect.fullName}`);
      } catch (aiError: any) {
        console.warn(`[AIChat] AI generation failed, using default:`, aiError.message);
        finalPrompt = 'Hi, how are you doing?';
      }
    }

    // Create new AI chat
    const chat = await prisma.aIChat.create({
      data: {
        prospectId,
        tenantId,
        linkedInAccountId,
        initialPrompt: finalPrompt || 'Hi, how are you doing?',
        followUpDays: followUpDays || [3, 5, 7],
        status: 'ACTIVE',
      },
    });

    console.log(`[AIChat] Created AI chat ${chat.id} for prospect ${prospectId}`);

    // Send initial message immediately
    try {
      await this.sendInitialMessage(chat.id, tenantId);
      console.log(`[AIChat] ✅ Initial message sent successfully for chat ${chat.id}`);
    } catch (error: any) {
      console.error(`[AIChat] ❌ Failed to send initial message for chat ${chat.id}:`, error.message);
      // Don't throw - chat is created, message can be retried
    }

    return chat;
  }

  /**
   * Send initial AI message
   */
  async sendInitialMessage(chatId: string, tenantId: string) {
    const chat = await prisma.aIChat.findUnique({
      where: { id: chatId },
      include: {
        prospect: true,
        linkedInAccount: true,
      },
    });

    if (!chat) {
      throw new Error(`AI chat ${chatId} not found`);
    }

    if (chat.status !== 'ACTIVE') {
      console.log(`[AIChat] Chat ${chatId} is not active, skipping initial message`);
      return;
    }

    if (chat.initialMessageSentAt) {
      console.log(`[AIChat] Initial message already sent for chat ${chatId}`);
      return;
    }

    try {
      console.log(`[AIChat] Attempting to send initial message for chat ${chatId} to prospect ${chat.prospect.fullName || chat.prospect.linkedInUrl}`);
      console.log(`[AIChat] Prospect status: ${chat.prospect.status}, LinkedIn ID: ${chat.prospect.linkedInId}, URL: ${chat.prospect.linkedInUrl}`);
      console.log(`[AIChat] LinkedIn Account: ${chat.linkedInAccount?.profileName || chat.linkedInAccount?.id}, Unipile ID: ${chat.linkedInAccount?.unipileId}`);
      
      // Send message via LinkedIn to connected user
      await linkedinService.sendMessageToConnectedUser({
        tenantId,
        linkedinProfileId: chat.prospect.linkedInId || chat.prospect.linkedInUrl,
        message: chat.initialPrompt,
      });

      // Calculate first follow-up date
      const followUpDays = (chat.followUpDays as number[]) || [3, 5, 7];
      const firstFollowUpDays = followUpDays.length > 0 ? followUpDays[0] : 3;
      const nextFollowUpDate = new Date(Date.now() + firstFollowUpDays * 24 * 60 * 60 * 1000);

      // Update chat with initial message sent and set first follow-up date
      await prisma.aIChat.update({
        where: { id: chatId },
        data: {
          initialMessageSentAt: new Date(),
          totalMessagesSent: 1,
          followUpSequence: 0,
          nextFollowUpDate, // Set first follow-up date
        },
      });

      console.log(`[AIChat] ✅ Initial message sent for chat ${chatId}, next follow-up scheduled for ${nextFollowUpDate.toISOString()}`);
    } catch (error: any) {
      console.error(`[AIChat] ❌ Failed to send initial message for chat ${chatId}:`, {
        error: error.message,
        stack: error.stack,
        prospectId: chat.prospect.id,
        prospectStatus: chat.prospect.status,
        linkedInId: chat.prospect.linkedInId,
        linkedInUrl: chat.prospect.linkedInUrl,
        tenantId,
      });
      throw error;
    }
  }

  /**
   * Send follow-up message
   */
  async sendFollowUp(options: SendFollowUpOptions) {
    const { chatId, tenantId } = options;

    const chat = await prisma.aIChat.findUnique({
      where: { id: chatId },
      include: {
        prospect: true,
        linkedInAccount: true,
      },
    });

    if (!chat) {
      throw new Error(`AI chat ${chatId} not found`);
    }

    if (chat.status !== 'ACTIVE') {
      console.log(`[AIChat] Chat ${chatId} is not active, skipping follow-up`);
      return;
    }

    // CRITICAL: Only send follow-ups if initial message was sent via AI
    if (!chat.initialMessageSentAt) {
      console.log(`[AIChat] Initial message not sent yet for chat ${chatId}, skipping follow-up`);
      return;
    }

    // Check if prospect has replied
    if (chat.prospectRepliedAt) {
      console.log(`[AIChat] Prospect has replied, no follow-up needed for chat ${chatId}`);
      return;
    }

    const followUpDays = (chat.followUpDays as number[]) || [3, 5, 7];
    const currentSequence = chat.followUpSequence;

    if (currentSequence >= followUpDays.length) {
      console.log(`[AIChat] All follow-ups sent for chat ${chatId}`);
      // Clear nextFollowUpDate if all follow-ups are done
      await prisma.aIChat.update({
        where: { id: chatId },
        data: { nextFollowUpDate: null },
      });
      return;
    }

    // If nextFollowUpDate is set and in the past, send the follow-up
    // Otherwise check if enough days have passed
    if (chat.nextFollowUpDate) {
      const nextFollowUpTime = new Date(chat.nextFollowUpDate).getTime();
      const now = Date.now();
      if (nextFollowUpTime > now) {
        const daysUntilFollowUp = Math.ceil((nextFollowUpTime - now) / (1000 * 60 * 60 * 24));
        console.log(
          `[AIChat] Follow-up scheduled for ${chat.nextFollowUpDate.toISOString()} (${daysUntilFollowUp} days remaining) for chat ${chatId}`,
        );
        return;
      }
    } else {
      // Fallback: check days since last message
      const daysSinceLastMessage = this.getDaysSinceLastMessage(chat);
      const requiredDays = followUpDays[currentSequence];

      if (daysSinceLastMessage < requiredDays) {
        console.log(
          `[AIChat] Not enough days passed (${daysSinceLastMessage}/${requiredDays}) for chat ${chatId}`,
        );
        return;
      }
    }

    try {
      console.log(`[AIChat] Sending follow-up ${currentSequence + 1} for chat ${chatId} to prospect ${chat.prospect.fullName || chat.prospect.linkedInUrl}`);
      
      // Generate follow-up message using AI
      const followUpMessage = await this.generateFollowUpMessage(
        currentSequence + 1,
        chat.prospect,
        tenantId,
      );

      // Send message via LinkedIn to connected user
      await linkedinService.sendMessageToConnectedUser({
        tenantId,
        linkedinProfileId: chat.prospect.linkedInId || chat.prospect.linkedInUrl,
        message: followUpMessage,
      });

      // Calculate next follow-up date
      const nextSequence = currentSequence + 1;
      const nextFollowUpDays = nextSequence < followUpDays.length ? followUpDays[nextSequence] : null;
      const nextFollowUpDate = nextFollowUpDays
        ? new Date(Date.now() + nextFollowUpDays * 24 * 60 * 60 * 1000)
        : null;

      // Update chat
      await prisma.aIChat.update({
        where: { id: chatId },
        data: {
          lastFollowUpSentAt: new Date(),
          nextFollowUpDate,
          totalMessagesSent: chat.totalMessagesSent + 1,
          followUpSequence: nextSequence,
        },
      });

      console.log(`[AIChat] ✅ Follow-up ${nextSequence} sent for chat ${chatId}${nextFollowUpDate ? `, next follow-up scheduled for ${nextFollowUpDate.toISOString()}` : ' (no more follow-ups)'}`);
    } catch (error: any) {
      console.error(`[AIChat] ❌ Failed to send follow-up for chat ${chatId}:`, {
        error: error.message,
        stack: error.stack,
        prospectId: chat.prospect.id,
        prospectStatus: chat.prospect.status,
        linkedInId: chat.prospect.linkedInId,
        linkedInUrl: chat.prospect.linkedInUrl,
        tenantId,
        sequence: currentSequence + 1,
      });
      throw error;
    }
  }

  /**
   * Send meeting link (closes chat)
   */
  async sendMeetingLink(options: SendMeetingLinkOptions) {
    const { chatId, tenantId, meetingLink } = options;

    const chat = await prisma.aIChat.findUnique({
      where: { id: chatId },
      include: {
        prospect: true,
        linkedInAccount: true,
      },
    });

    if (!chat) {
      throw new Error(`AI chat ${chatId} not found`);
    }

    if (chat.status === 'CLOSED') {
      throw new Error(`Chat ${chatId} is already closed`);
    }

    try {
      // Send meeting link message
      const meetingMessage = `Great! Let's schedule a call. Here's the meeting link: ${meetingLink}`;

      await linkedinService.sendMessageToConnectedUser({
        tenantId,
        linkedinProfileId: chat.prospect.linkedInId || chat.prospect.linkedInUrl,
        message: meetingMessage,
      });

      // Close chat and mark as confirmed
      await prisma.aIChat.update({
        where: { id: chatId },
        data: {
          status: 'CLOSED',
          meetingLink,
          meetingLinkSentAt: new Date(),
          closedAt: new Date(),
          prospectRepliedAt: new Date(), // Mark as replied since meeting is confirmed
        },
      });

      console.log(`[AIChat] ✅ Meeting link sent and chat closed (confirmed) for chat ${chatId}`);
    } catch (error: any) {
      console.error(`[AIChat] ❌ Failed to send meeting link:`, error.message);
      throw error;
    }
  }

  /**
   * Check if message contains meeting link and close chat if found
   */
  async checkAndCloseForMeetingLink(prospectId: string, tenantId: string, messageText: string) {
    // Check for meeting links (Google Meet, Zoom, Calendly, Cal.com)
    const meetingLinkPattern = /(https?:\/\/[^\s]*(?:meet\.google\.com|zoom\.us|calendly\.com|cal\.com)[^\s]*)/i;
    const match = messageText.match(meetingLinkPattern);
    
    if (match) {
      const meetingLink = match[1];
      const chat = await prisma.aIChat.findFirst({
        where: {
          prospectId,
          tenantId,
          status: 'ACTIVE',
        },
      });

      if (chat) {
        await prisma.aIChat.update({
          where: { id: chat.id },
          data: {
            status: 'CLOSED',
            meetingLink,
            meetingLinkSentAt: new Date(),
            closedAt: new Date(),
            prospectRepliedAt: new Date(), // Mark as confirmed
          },
        });
        console.log(`[AIChat] ✅ Chat closed due to meeting link detected: ${meetingLink}`);
        return true;
      }
    }
    return false;
  }

  /**
   * Process pending follow-ups (called by cron job)
   * Also retries failed initial messages and fixes stuck chats
   */
  async processPendingFollowUps() {
    const now = new Date();

    // First, fix stuck chats (chats with initialMessageSentAt but no nextFollowUpDate)
    await this.fixStuckChats();

    // First, retry failed initial messages (chats without initialMessageSentAt but older than 1 hour)
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const failedInitialChats = await prisma.aIChat.findMany({
      where: {
        status: 'ACTIVE',
        initialMessageSentAt: null,
        createdAt: {
          lte: oneHourAgo, // Only retry if chat is at least 1 hour old
        },
        prospectRepliedAt: null,
      },
      include: {
        prospect: true,
        tenant: true,
        linkedInAccount: true,
      },
    });

    console.log(`[AIChat] Found ${failedInitialChats.length} chats with failed initial messages, retrying...`);

    for (const chat of failedInitialChats) {
      try {
        await this.sendInitialMessage(chat.id, chat.tenantId);
        console.log(`[AIChat] ✅ Retried initial message for chat ${chat.id}`);
      } catch (error: any) {
        console.error(`[AIChat] ❌ Failed to retry initial message for chat ${chat.id}:`, error.message);
      }
    }

    // Then process pending follow-ups
    const pendingChats = await prisma.aIChat.findMany({
      where: {
        status: 'ACTIVE',
        nextFollowUpDate: {
          lte: now,
        },
        prospectRepliedAt: null, // Only if prospect hasn't replied
        initialMessageSentAt: { not: null }, // CRITICAL: Only process if initial message was sent
      },
      include: {
        prospect: true,
        tenant: true,
        linkedInAccount: true,
      },
    });

    console.log(`[AIChat] Processing ${pendingChats.length} pending follow-ups...`);

    for (const chat of pendingChats) {
      try {
        await this.sendFollowUp({
          chatId: chat.id,
          tenantId: chat.tenantId,
        });
      } catch (error: any) {
        console.error(`[AIChat] Failed to process follow-up for chat ${chat.id}:`, error.message);
      }
    }

    return failedInitialChats.length + pendingChats.length;
  }

  /**
   * Get days since last message
   */
  private getDaysSinceLastMessage(chat: any): number {
    const lastMessageDate = chat.lastFollowUpSentAt || chat.initialMessageSentAt;
    if (!lastMessageDate) {
      return 0;
    }

    const now = new Date();
    const diffTime = now.getTime() - new Date(lastMessageDate).getTime();
    return Math.floor(diffTime / (1000 * 60 * 60 * 24));
  }

  /**
   * Generate follow-up message using AI if available
   */
  private async generateFollowUpMessage(
    sequence: number,
    prospect: any,
    tenantId: string,
  ): Promise<string> {
    // Try to use AI for follow-up messages
    try {
      const { aiService } = await import('../ai/ai.service.js');
      const aiMessage = await aiService.generateMessage(
        {
          sequence: (sequence + 1) as 1 | 2 | 3, // sequence 1 = first follow-up, etc.
          prospectData: {
            firstName: prospect.firstName,
            lastName: prospect.lastName,
            fullName: prospect.fullName,
            headline: prospect.headline || undefined,
            location: prospect.location || undefined,
            company: prospect.company || undefined,
            position: prospect.position || undefined,
          },
          tone: 'FRIENDLY',
        },
        tenantId,
      );
      return aiMessage;
    } catch (error: any) {
      // Fall back to default messages if AI fails
      console.warn(`[AIChat] AI follow-up generation failed, using default:`, error.message);
      const messages = [
        "Hi! Just wanted to follow up on my previous message. Would love to hear your thoughts!",
        "Hey! I know you're busy, but I'd really appreciate a quick response when you have a moment.",
        "Hi there! This is my final follow-up. If you're interested, I'd love to connect. If not, no worries!",
      ];
      return messages[sequence - 1] || messages[messages.length - 1];
    }
  }

  /**
   * Update chat when prospect replies
   */
  async markProspectReplied(prospectId: string, tenantId: string) {
    const chat = await prisma.aIChat.findFirst({
      where: {
        prospectId,
        tenantId,
        status: 'ACTIVE',
      },
    });

    if (chat && !chat.prospectRepliedAt) {
      await prisma.aIChat.update({
        where: { id: chat.id },
        data: {
          prospectRepliedAt: new Date(),
          nextFollowUpDate: null, // Cancel follow-ups
        },
      });

      console.log(`[AIChat] Marked prospect as replied for chat ${chat.id}`);
    }
  }

  /**
   * Get all AI chats for a tenant
   */
  async getChats(tenantId: string, status?: string) {
    return prisma.aIChat.findMany({
      where: {
        tenantId,
        ...(status && { status: status as any }),
      },
      include: {
        prospect: {
          select: {
            id: true,
            fullName: true,
            linkedInUrl: true,
            company: true,
            position: true,
            avatarUrl: true,
          },
        },
        linkedInAccount: {
          select: {
            id: true,
            profileName: true,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  /**
   * Update chat configuration
   */
  async updateChatConfig(chatId: string, tenantId: string, data: { initialPrompt?: string; followUpDays?: number[] }) {
    const chat = await prisma.aIChat.findFirst({
      where: {
        id: chatId,
        tenantId,
      },
    });

    if (!chat) {
      throw new Error(`AI chat ${chatId} not found`);
    }

    return prisma.aIChat.update({
      where: { id: chatId },
      data: {
        ...(data.initialPrompt && { initialPrompt: data.initialPrompt }),
        ...(data.followUpDays && { followUpDays: data.followUpDays }),
      },
    });
  }

  /**
   * Fix existing chats that have initialMessageSentAt but no nextFollowUpDate
   * This fixes chats created before the fix was implemented
   */
  async fixStuckChats() {
    const now = new Date();
    const stuckChats = await prisma.aIChat.findMany({
      where: {
        status: 'ACTIVE',
        initialMessageSentAt: { not: null },
        nextFollowUpDate: null,
        prospectRepliedAt: null,
      },
      include: {
        prospect: true,
      },
    });

    console.log(`[AIChat] Found ${stuckChats.length} stuck chats to fix...`);

    let fixedCount = 0;
    for (const chat of stuckChats) {
      try {
        const followUpDays = (chat.followUpDays as number[]) || [3, 5, 7];
        const currentSequence = chat.followUpSequence || 0;

        if (currentSequence >= followUpDays.length) {
          // All follow-ups sent, mark as done
          await prisma.aIChat.update({
            where: { id: chat.id },
            data: { nextFollowUpDate: null },
          });
          continue;
        }

        // Calculate next follow-up date based on when initial message was sent
        const initialSentDate = chat.initialMessageSentAt!;
        const daysSinceInitial = Math.floor((now.getTime() - initialSentDate.getTime()) / (1000 * 60 * 60 * 24));
        const requiredDays = followUpDays[currentSequence];

        let nextFollowUpDate: Date | null = null;
        if (daysSinceInitial >= requiredDays) {
          // Should have been sent already, schedule immediately (or in 1 hour)
          nextFollowUpDate = new Date(now.getTime() + 60 * 60 * 1000);
        } else {
          // Schedule for when it should be sent
          const daysRemaining = requiredDays - daysSinceInitial;
          nextFollowUpDate = new Date(now.getTime() + daysRemaining * 24 * 60 * 60 * 1000);
        }

        await prisma.aIChat.update({
          where: { id: chat.id },
          data: { nextFollowUpDate },
        });

        fixedCount++;
        console.log(`[AIChat] Fixed stuck chat ${chat.id}, next follow-up scheduled for ${nextFollowUpDate.toISOString()}`);
      } catch (error: any) {
        console.error(`[AIChat] Failed to fix stuck chat ${chat.id}:`, error.message);
      }
    }

    console.log(`[AIChat] ✅ Fixed ${fixedCount} stuck chats`);
    return fixedCount;
  }

  /**
   * Create AI chats for all connected prospects that don't have one
   * Useful for fixing manually connected users or missed webhooks
   */
  async createMissingAIChats(tenantId: string) {
    console.log(`[AIChat] Creating missing AI chats for tenant ${tenantId}...`);

    // Find all connected prospects without active AI chats
    const connectedProspects = await prisma.prospect.findMany({
      where: {
        tenantId,
        status: 'CONNECTED',
        connectionAcceptedAt: { not: null },
        aiChats: {
          none: {
            status: 'ACTIVE',
          },
        },
      },
      include: {
        linkedInAccount: true,
      },
    });

    console.log(`[AIChat] Found ${connectedProspects.length} connected prospects without AI chats`);

    let createdCount = 0;
    let errorCount = 0;

    for (const prospect of connectedProspects) {
      try {
        const chat = await this.createAIChat({
          prospectId: prospect.id,
          tenantId: prospect.tenantId,
          linkedInAccountId: prospect.linkedInAccountId || '',
          initialPrompt: 'Hi, how are you doing?',
          followUpDays: [3, 5, 7],
        });
        createdCount++;
        console.log(`[AIChat] ✅ Created AI chat for prospect ${prospect.fullName} (Chat ID: ${chat.id})`);
      } catch (error: any) {
        errorCount++;
        console.error(`[AIChat] ❌ Failed to create AI chat for prospect ${prospect.fullName}:`, error.message);
      }
    }

    console.log(`[AIChat] ✅ Created ${createdCount} AI chats, ${errorCount} errors`);
    return { created: createdCount, errors: errorCount, total: connectedProspects.length };
  }
}

export const aiChatService = new AIChatService();
