import { prisma } from '../../db/prisma/client.js';
import type { ProspectStatus, ConversationStatus, MessageStatus } from '../../types/prisma.js';
import { aiChatService } from '../ai-chat/ai-chat.service.js';

/**
 * Unipile Webhook Service
 * Processes LinkedIn events from Unipile
 */

interface UnipileWebhookEvent {
  type: string;
  account_id: string;
  provider: string;
  object: any;
  timestamp?: string;
}

class UnipileWebhookService {
  /**
   * Handle incoming Unipile webhook
   */
  async handleWebhook(event: UnipileWebhookEvent) {
    // Store webhook event
    const webhookRecord = await prisma.webhookEvent.create({
      data: {
        source: 'UNIPILE',
        type: event.type,
        payload: event as any,
        processed: false,
      },
    });

    try {
      // Process event based on type
      switch (event.type) {
        case 'MESSAGE_RECEIVED':
        case 'message.received':
          await this.handleMessageReceived(event);
          break;

        case 'CONNECTION_ACCEPTED':
        case 'connection.accepted':
        case 'new_relation':
          await this.handleConnectionAccepted(event);
          break;

        case 'ACCOUNT_STATUS_CHANGED':
        case 'account.status':
          await this.handleAccountStatusChanged(event);
          break;

        case 'MESSAGE_SENT':
        case 'message.sent':
          await this.handleMessageSent(event);
          break;

        default:
          console.log(`Unhandled webhook type: ${event.type}`);
      }

      // Mark as processed
      await prisma.webhookEvent.update({
        where: { id: webhookRecord.id },
        data: {
          processed: true,
          processedAt: new Date(),
        },
      });

      return { success: true, eventId: webhookRecord.id };
    } catch (error: any) {
      console.error('Webhook processing error:', error);

      // Update with error
      await prisma.webhookEvent.update({
        where: { id: webhookRecord.id },
        data: {
          processed: true,
          processedAt: new Date(),
          errorMessage: error.message,
        },
      });

      throw error;
    }
  }

  /**
   * Handle message received event (prospect replied)
   */
  private async handleMessageReceived(event: UnipileWebhookEvent) {
    const message = event.object;
    const accountId = event.account_id;

    // Find LinkedIn account
    const linkedInAccount = await prisma.linkedInAccount.findUnique({
      where: { unipileId: accountId },
    });

    if (!linkedInAccount) {
      console.error(`LinkedIn account not found for unipileId: ${accountId}`);
      return;
    }

    // Find prospect by LinkedIn profile
    const senderProfileUrl = message.sender?.profile_url || message.from?.profile_url;
    const senderLinkedInId = message.sender?.linkedin_id || message.from?.linkedin_id;

    const prospect = await prisma.prospect.findFirst({
      where: {
        linkedInAccountId: linkedInAccount.id,
        OR: [
          { linkedInUrl: senderProfileUrl },
          ...(senderLinkedInId ? [{ linkedInId: senderLinkedInId }] : []),
        ],
      },
    });

    if (!prospect) {
      console.log('Prospect not found for incoming message');
      return;
    }

    // Check if message contains Google Meet link (counts as confirmed)
    const messageText = message.text || message.body || message.content || '';
    const hasGoogleMeet = /meet\.google\.com|zoom\.us|calendly\.com|cal\.com/i.test(messageText);

    // Update prospect status to REPLIED
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        status: 'REPLIED' as ProspectStatus,
        repliedAt: new Date(),
        lastMessageAt: new Date(),
      },
    });

    // Mark AI chat as replied (stops follow-ups)
    try {
      await aiChatService.markProspectReplied(prospect.id, linkedInAccount.tenantId);
      
      // If message contains meeting link, close the chat (counts as confirmed)
      if (hasGoogleMeet) {
        const meetingLinkMatch = messageText.match(/(https?:\/\/[^\s]*(?:meet\.google\.com|zoom\.us|calendly\.com|cal\.com)[^\s]*)/i);
        const meetingLink = meetingLinkMatch ? meetingLinkMatch[1] : messageText;
        
        const chat = await prisma.aIChat.findFirst({
          where: {
            prospectId: prospect.id,
            tenantId: linkedInAccount.tenantId,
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
          console.log(`✅ AI chat closed and confirmed due to meeting link in message`);
        }
      }
    } catch (chatError: any) {
      // Don't fail if AI chat update fails
      console.error(`⚠️ Failed to mark AI chat as replied:`, chatError.message);
    }

    // Find or create conversation
    const threadId = message.thread_id || message.conversation_id;
    let conversation = await prisma.conversation.findUnique({
      where: { unipileThreadId: threadId },
    });

    if (!conversation && threadId) {
      conversation = await prisma.conversation.create({
        data: {
          prospectId: prospect.id,
          unipileThreadId: threadId,
          status: 'REPLIED' as ConversationStatus,
          lastMessageAt: new Date(),
          prospectRepliedAt: new Date(),
        },
      });
    } else if (conversation) {
      await prisma.conversation.update({
        where: { id: conversation.id },
        data: {
          status: 'REPLIED' as ConversationStatus,
          lastMessageAt: new Date(),
          prospectRepliedAt: new Date(),
        },
      });
    }

    console.log(`✅ Prospect ${prospect.fullName} replied!`);
  }

  /**
   * Handle connection accepted event
   */
  private async handleConnectionAccepted(event: UnipileWebhookEvent) {
    const connection = event.object;
    const accountId = event.account_id;

    // Find LinkedIn account
    const linkedInAccount = await prisma.linkedInAccount.findUnique({
      where: { unipileId: accountId },
    });

    if (!linkedInAccount) {
      console.error(`LinkedIn account not found for unipileId: ${accountId}`);
      return;
    }

    // Find prospect
    const profileUrl = connection.profile_url || connection.public_identifier;
    const linkedInId = connection.linkedin_id || connection.urn_id;

    // Find prospect - check all statuses first (might be SCRAPED, ENRICHED, etc.)
    let prospect = await prisma.prospect.findFirst({
      where: {
        linkedInAccountId: linkedInAccount.id,
        OR: [
          ...(profileUrl ? [{ linkedInUrl: profileUrl }] : []),
          ...(linkedInId ? [{ linkedInId }] : []),
        ],
      },
    });

    // If prospect doesn't exist, create it (for manually connected users)
    if (!prospect) {
      console.log(`[Webhook] Prospect not found, creating new prospect for connection acceptance:`, {
        profileUrl,
        linkedInId,
        accountId: linkedInAccount.id,
        tenantId: linkedInAccount.tenantId,
      });

      try {
        // Extract name from connection data if available
        const firstName = connection.first_name || connection.firstName || '';
        const lastName = connection.last_name || connection.lastName || '';
        const fullName = connection.full_name || connection.fullName || 
          (firstName && lastName ? `${firstName} ${lastName}` : '') ||
          connection.name || 
          'Unknown';

        prospect = await prisma.prospect.create({
          data: {
            tenantId: linkedInAccount.tenantId,
            linkedInAccountId: linkedInAccount.id,
            linkedInUrl: profileUrl || undefined,
            linkedInId: linkedInId || undefined,
            firstName: firstName || undefined,
            lastName: lastName || undefined,
            fullName: fullName,
            headline: connection.headline || connection.title || undefined,
            location: connection.location || connection.geo_location || undefined,
            company: connection.company || connection.company_name || undefined,
            position: connection.position || connection.title || undefined,
            avatarUrl: connection.profile_picture_url || connection.avatar_url || undefined,
            status: 'CONNECTED' as ProspectStatus,
            connectionAcceptedAt: new Date(),
            source: 'MANUAL_CONNECTION', // Mark as manually connected
          },
        });

        console.log(`[Webhook] ✅ Created new prospect for manually connected user: ${prospect.fullName} (ID: ${prospect.id})`);
      } catch (createError: any) {
        console.error(`[Webhook] ❌ Failed to create prospect for connection acceptance:`, {
          error: createError.message,
          profileUrl,
          linkedInId,
        });
        // If creation fails due to unique constraint, try to find again
        if (createError.code === 'P2002') {
          prospect = await prisma.prospect.findFirst({
            where: {
              linkedInAccountId: linkedInAccount.id,
              OR: [
                ...(profileUrl ? [{ linkedInUrl: profileUrl }] : []),
                ...(linkedInId ? [{ linkedInId }] : []),
              ],
            },
          });
        }
        if (!prospect) {
          console.error(`[Webhook] Could not create or find prospect, skipping AI chat creation`);
          return;
        }
      }
    } else {
      // Prospect exists, update status to CONNECTED
      await prisma.prospect.update({
        where: { id: prospect.id },
        data: {
          status: 'CONNECTED' as ProspectStatus,
          connectionAcceptedAt: new Date(),
        },
      });

      console.log(`✅ Connection accepted by ${prospect.fullName} (Prospect ID: ${prospect.id})`);
    }

    // Check if welcome message automation is enabled
    const automation = await prisma.connectionAutomation.findFirst({
      where: {
        tenantId: prospect.tenantId,
        linkedInAccountId: linkedInAccount.id,
        status: 'RUNNING',
        sendWelcomeMessage: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (automation && automation.sendWelcomeMessage) {
      // Send welcome message via browser automation (for first-time messages)
      try {
        console.log(`[Webhook] Sending welcome message to ${prospect.fullName} (automation enabled)...`);
        
        // Import services
        const { linkedInBrowserMessengerService } = await import('../linkedin/linkedin-browser-messenger.service.js');
        const { welcomeMessageGeneratorService } = await import('../linkedin/welcome-message-generator.service.js');
        
        // Generate AI welcome message
        const welcomeMessage = await welcomeMessageGeneratorService.generateWelcomeMessage({
          prospectName: prospect.fullName,
          prospectHeadline: prospect.headline || undefined,
          prospectCompany: prospect.company || undefined,
          prospectLocation: prospect.location || undefined,
          profileSummary: prospect.profileSummary || undefined,
          customPrompt: automation.welcomeMessagePrompt || undefined,
        });

        console.log(`✅ Generated welcome message for ${prospect.fullName}: ${welcomeMessage.substring(0, 50)}...`);

        // Add delay if configured
        if (automation.welcomeMessageDelay > 0) {
          console.log(`⏳ Waiting ${automation.welcomeMessageDelay}s before sending welcome message...`);
          await new Promise((resolve) => setTimeout(resolve, automation.welcomeMessageDelay * 1000));
        }

        // Send via browser automation
        await linkedInBrowserMessengerService.sendMessage({
          tenantId: prospect.tenantId,
          linkedInAccountId: linkedInAccount.id,
          profileUrl: prospect.linkedInUrl,
          message: welcomeMessage,
        });

        console.log(`✅ Welcome message sent to ${prospect.fullName} via browser`);

        // Update prospect
        await prisma.prospect.update({
          where: { id: prospect.id },
          data: { lastMessageAt: new Date() },
        });

        // Update automation stats
        await prisma.connectionAutomation.update({
          where: { id: automation.id },
          data: { welcomeMessagesSent: { increment: 1 } },
        });

        console.log(`✅ Welcome message automation completed for ${prospect.fullName}`);
      } catch (welcomeError: any) {
        console.error(`❌ Failed to send welcome message to ${prospect.fullName}:`, {
          error: welcomeError.message,
          stack: welcomeError.stack,
        });
        // Don't fail the webhook - just log the error
      }
    } else {
      console.log(`[Webhook] Welcome message automation disabled or not found for tenant ${prospect.tenantId}`);
    }

    // Create AI chat for this connection and send initial message
    // This is the existing flow - keeping it for backward compatibility
    try {
      console.log(`[Webhook] Creating AI chat for prospect ${prospect.fullName}...`);
      const chat = await aiChatService.createAIChat({
        prospectId: prospect.id,
        tenantId: prospect.tenantId,
        linkedInAccountId: linkedInAccount.id,
        initialPrompt: automation?.welcomeMessagePrompt || 'Hi, how are you doing?', // Use custom prompt if available
        followUpDays: [3, 5, 7], // Default follow-up schedule
      });
      console.log(`✅ AI chat created and initial message sent for prospect ${prospect.fullName} (Chat ID: ${chat.id})`);
    } catch (chatError: any) {
      // Don't fail the webhook if AI chat creation fails, but log the error
      console.error(`⚠️ Failed to create AI chat for prospect ${prospect.fullName}:`, {
        error: chatError.message,
        stack: chatError.stack,
        prospectId: prospect.id,
        tenantId: prospect.tenantId,
      });
    }
  }

  /**
   * Handle account status change event
   */
  private async handleAccountStatusChanged(event: UnipileWebhookEvent) {
    const accountId = event.account_id;
    const status = event.object?.status || 'UNKNOWN';

    // Update LinkedIn account
    const linkedInAccount = await prisma.linkedInAccount.findUnique({
      where: { unipileId: accountId },
    });

    if (!linkedInAccount) {
      console.error(`LinkedIn account not found for unipileId: ${accountId}`);
      return;
    }

    await prisma.linkedInAccount.update({
      where: { id: linkedInAccount.id },
      data: {
        status,
        isActive: status === 'OK',
      },
    });

    console.log(`LinkedIn account ${accountId} status changed to: ${status}`);
  }

  /**
   * Handle message sent confirmation
   */
  private async handleMessageSent(event: UnipileWebhookEvent) {
    const message = event.object;
    const unipileMessageId = message.message_id || message.id;

    if (!unipileMessageId) {
      return;
    }

    // Find message in database
    const dbMessage = await prisma.message.findUnique({
      where: { unipileMessageId },
      include: {
        prospect: true,
      },
    });

    if (!dbMessage) {
      return;
    }

    // Update message status
    await prisma.message.update({
      where: { id: dbMessage.id },
      data: {
        status: 'SENT' as MessageStatus,
        sentAt: new Date(),
      },
    });

    // Update prospect last message time
    await prisma.prospect.update({
      where: { id: dbMessage.prospectId },
      data: {
        lastMessageAt: new Date(),
      },
    });

    // Check if message contains meeting link (Google Meet, Zoom, Calendly, Cal.com)
    const messageText = dbMessage.body || message.text || message.body || message.content || '';
    const hasMeetingLink = /meet\.google\.com|zoom\.us|calendly\.com|cal\.com/i.test(messageText);

    if (hasMeetingLink) {
      // Close AI chat if meeting link is sent
      try {
        const meetingLinkMatch = messageText.match(/(https?:\/\/[^\s]*(?:meet\.google\.com|zoom\.us|calendly\.com|cal\.com)[^\s]*)/i);
        const meetingLink = meetingLinkMatch ? meetingLinkMatch[1] : messageText;

        const chat = await prisma.aIChat.findFirst({
          where: {
            prospectId: dbMessage.prospectId,
            tenantId: dbMessage.prospect.tenantId,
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
          console.log(`✅ AI chat closed and confirmed due to meeting link in sent message`);
        }
      } catch (chatError: any) {
        console.error(`⚠️ Failed to close AI chat for meeting link:`, chatError.message);
      }
    }

    console.log(`✅ Message sent confirmation received`);
  }
}

export const unipileWebhookService = new UnipileWebhookService();
