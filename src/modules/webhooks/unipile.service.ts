import { prisma } from '../../db/prisma/client.js';
import type { ProspectStatus, ConversationStatus, MessageStatus } from '../../types/prisma.js';
import { aiChatService } from '../ai-chat/ai-chat.service.js';
import { followUpCalculatorService } from './followup-calculator.service.js';

/**
 * Unipile Webhook Service
 * Processes LinkedIn events from Unipile
 * 
 * STEP 1 IMPLEMENTATION:
 * - Tracks message direction (sent vs received)
 * - Updates message counts (sent, received, total)
 * - Stores last message text
 * - Stores full conversation thread (linkedinThread)
 * - Calculates follow-up dates based on status
 * - Updates chatId, hasReplied, lastContactedByProspectAt
 */

interface UnipileWebhookEvent {
  type: string;
  account_id: string;
  provider: string;
  object: any;
  timestamp?: string;
}

interface ThreadMessage {
  id: string;
  direction: 'SENT' | 'RECEIVED';
  text: string;
  timestamp: string;
  senderName?: string;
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
      // Note: Unipile sends different formats: message_received, message.received, MESSAGE_RECEIVED
      switch (event.type) {
        case 'MESSAGE_RECEIVED':
        case 'message.received':
        case 'message_received':  // ✅ Added underscore variant
          await this.handleMessageReceived(event);
          break;

        case 'CONNECTION_ACCEPTED':
        case 'connection.accepted':
        case 'connection_accepted':  // ✅ Added underscore variant
        case 'new_relation':
          await this.handleConnectionAccepted(event);
          break;

        case 'CONNECTION_REJECTED':
        case 'connection.rejected':
        case 'connection_rejected':  // ✅ Added underscore variant
        case 'connection.declined':
        case 'connection_declined':
          await this.handleConnectionRejected(event);
          break;

        case 'ACCOUNT_STATUS_CHANGED':
        case 'account.status':
        case 'account_status':  // ✅ Added underscore variant
          await this.handleAccountStatusChanged(event);
          break;

        case 'MESSAGE_SENT':
        case 'message.sent':
        case 'message_sent':  // ✅ Added underscore variant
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
   * STEP 1: Full message tracking implementation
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

    // Extract sender info from various possible locations in the webhook payload
    const senderProfileUrl = message.sender?.profile_url || message.sender?.attendee_profile_url || 
                            message.from?.profile_url || message.attendees?.[0]?.attendee_profile_url;
    const senderLinkedInId = message.sender?.linkedin_id || message.sender?.attendee_provider_id ||
                            message.from?.linkedin_id || message.attendees?.[0]?.attendee_provider_id;
    const senderName = message.sender?.name || message.sender?.attendee_name || 
                      message.from?.name || message.attendees?.[0]?.attendee_name || 'Unknown';
    const chatId = message.chat_id || message.thread_id || message.conversation_id;

    console.log(`📨 [Step 1] Processing message from: ${senderName}`, {
      senderProfileUrl,
      senderLinkedInId,
      chatId,
      accountId,
    });

    // ✅ Check if sender is one of the user's own LinkedIn accounts (skip if so)
    const ownAccounts = await prisma.linkedInAccount.findMany({
      where: { tenantId: linkedInAccount.tenantId },
      select: { profileUrl: true, profileName: true, unipileId: true },
    });
    
    const isOwnAccount = ownAccounts.some(acc => {
      // Match by profile URL (compare the username part)
      if (senderProfileUrl && acc.profileUrl) {
        const senderUsername = senderProfileUrl.split('/in/')[1]?.split('/')[0]?.toLowerCase();
        const accUsername = acc.profileUrl.split('/in/')[1]?.split('/')[0]?.toLowerCase();
        if (senderUsername && accUsername && senderUsername === accUsername) return true;
      }
      // Match by name if URLs don't match
      if (senderName && acc.profileName && 
          senderName.toLowerCase() === acc.profileName.toLowerCase()) return true;
      return false;
    });
    
    if (isOwnAccount) {
      console.log(`⏭️ [Step 1] Skipping - sender "${senderName}" is one of your own LinkedIn accounts`);
      return;
    }

    // Find prospect by LinkedIn profile, chat ID, or LinkedIn ID
    let prospect = await prisma.prospect.findFirst({
      where: {
        linkedInAccountId: linkedInAccount.id,
        OR: [
          ...(senderProfileUrl ? [{ linkedInUrl: senderProfileUrl }] : []),
          ...(senderLinkedInId ? [{ linkedInId: senderLinkedInId }] : []),
          ...(chatId ? [{ chatId }] : []),
        ],
      },
    });

    // ✅ STEP 1 FIX: Auto-create prospect if not found
    if (!prospect) {
      console.log(`📝 [Step 1] Prospect not found, creating new prospect for: ${senderName}`);
      
      try {
        // Create a new prospect for this message sender
        prospect = await prisma.prospect.create({
          data: {
            tenantId: linkedInAccount.tenantId,
            linkedInAccountId: linkedInAccount.id,
            linkedInUrl: senderProfileUrl || `https://linkedin.com/in/${senderLinkedInId || 'unknown'}`,
            linkedInId: senderLinkedInId || undefined,
            firstName: senderName.split(' ')[0] || 'Unknown',
            lastName: senderName.split(' ').slice(1).join(' ') || '',
            fullName: senderName,
            headline: message.sender?.occupation || message.sender?.attendee_specifics?.occupation || undefined,
            status: 'REPLIED' as ProspectStatus,
            chatId,
            source: 'WEBHOOK_MESSAGE', // Mark source as from webhook
            hasReplied: true,
            repliedAt: new Date(),
            connectionAcceptedAt: new Date(), // Assume connected if they can message
            // Initialize tracking fields
            messagesSentCount: 0,
            messagesReceivedCount: 0,
            totalMessageCount: 0,
          },
        });
        
        console.log(`✅ [Step 1] Created new prospect: ${prospect.fullName} (ID: ${prospect.id})`);
      } catch (createError: any) {
        // Handle unique constraint violation - prospect might exist with different identifier
        if (createError.code === 'P2002') {
          console.log(`⚠️ [Step 1] Prospect already exists (unique constraint), trying to find again...`);
          prospect = await prisma.prospect.findFirst({
            where: {
              tenantId: linkedInAccount.tenantId,
              OR: [
                ...(senderProfileUrl ? [{ linkedInUrl: senderProfileUrl }] : []),
                ...(chatId ? [{ chatId }] : []),
              ],
            },
          });
        }
        
        if (!prospect) {
          console.error(`❌ [Step 1] Failed to create prospect:`, createError.message);
          return;
        }
      }
    }

    // Extract message details
    const messageText = message.text || message.body || message.content || '';
    const messageId = message.id || message.message_id || `msg_${Date.now()}`;
    const timestamp = message.timestamp || event.timestamp || new Date().toISOString();
    
    // Check for meeting link (HOT_LEAD signal)
    const hasMeetingLink = /meet\.google\.com|zoom\.us|calendly\.com|cal\.com/i.test(messageText);

    // Build thread message entry
    const newThreadMessage: ThreadMessage = {
      id: messageId,
      direction: 'RECEIVED',
      text: messageText,
      timestamp,
      senderName,
    };

    // Get existing thread and append new message
    const existingThread = (prospect.linkedinThread as unknown as ThreadMessage[] | null) || [];
    const updatedThread = [...existingThread, newThreadMessage];

    // Analyze message for status determination
    let newStatus: ProspectStatus | string = 'REPLIED';
    
    if (hasMeetingLink) {
      newStatus = 'HOT_LEAD';
    } else {
      // Use follow-up calculator to analyze message
      newStatus = followUpCalculatorService.analyzeMessageForStatus(messageText, prospect.status);
    }

    // Calculate next follow-up date based on new status
    const nextFollowUpDate = followUpCalculatorService.calculateNextFollowUpDate(newStatus);

    // Check if this is a reply to an InMail by checking InMailMessage table
    const sentInMail = await prisma.inMailMessage.findFirst({
      where: {
        prospectId: prospect.id,
        status: { in: ['SENT', 'FOLLOW_UP'] },
      },
    });

    const isInmailReply = sentInMail !== null || prospect.inmailSent === true;

    // STEP 1: Update prospect with all tracking fields
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        status: newStatus as ProspectStatus,
        repliedAt: new Date(),
        lastMessageAt: new Date(),
        // New Step 1 fields
        chatId: chatId || prospect.chatId,
        linkedinThread: updatedThread as any,
        lastMessageText: messageText,
        messagesReceivedCount: { increment: 1 },
        totalMessageCount: { increment: 1 },
        hasReplied: true,
        lastContactedByProspectAt: new Date(),
        nextFollowUpDate,
        // InMail reply tracking - set to true if there's a sent InMail
        inmailReplied: isInmailReply ? true : prospect.inmailReplied,
        // Also ensure inmailSent is set if we found a sent InMail
        inmailSent: isInmailReply ? true : prospect.inmailSent,
      },
    });

    // Update InMailMessage record if this is a reply to InMail
    if (isInmailReply) {
      await prisma.inMailMessage.updateMany({
        where: {
          prospectId: prospect.id,
          status: { in: ['SENT', 'FOLLOW_UP'] },
        },
        data: {
          status: 'REPLIED',
          repliedAt: new Date(),
        },
      });
      console.log(`📧 [InMail] Marked InMail as replied for ${prospect.fullName}`);
    }

    console.log(`📥 [Step 1] Message RECEIVED from ${prospect.fullName}:`, {
      direction: 'RECEIVED',
      status: newStatus,
      messagesReceived: (prospect.messagesReceivedCount || 0) + 1,
      totalMessages: (prospect.totalMessageCount || 0) + 1,
      nextFollowUp: nextFollowUpDate?.toISOString() || 'none',
      chatId,
    });

    // Mark AI chat as replied (stops follow-ups)
    try {
      await aiChatService.markProspectReplied(prospect.id, linkedInAccount.tenantId);
      
      // If message contains meeting link, close the chat (counts as confirmed)
      if (hasMeetingLink) {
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
              prospectRepliedAt: new Date(),
            },
          });
          console.log(`✅ AI chat closed and confirmed due to meeting link in message`);
        }
      }
    } catch (chatError: any) {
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

    console.log(`✅ Prospect ${prospect.fullName} replied! Status: ${newStatus}`);

    // Trigger automatic response if automation is enabled
    try {
      const { connectionMessageAutomationService } = await import('../../services/connection-message-automation.service.js');
      const conversationId = chatId || message.conversation_id || message.chat_id || threadId;
      
      if (conversationId) {
        // Trigger in background (don't await to avoid blocking webhook)
        connectionMessageAutomationService.handleMessageReceived({
          prospectId: prospect.id,
          tenantId: linkedInAccount.tenantId,
          messageContent: messageText,
          conversationId,
        }).catch((error: any) => {
          console.error('[Webhook] Error triggering response automation:', error.message);
        });
        console.log(`[Webhook] ✅ Triggered response automation for prospect ${prospect.id}`);
      }
    } catch (error: any) {
      console.error('[Webhook] Failed to trigger response automation:', error.message);
    }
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

    // Update ConnectionRequest record if exists
    if (prospect) {
      await prisma.connectionRequest.updateMany({
        where: {
          prospectId: prospect.id,
          status: 'REQUEST_SENT',
        },
        data: {
          status: 'CONNECTED',
          acceptedAt: new Date(),
        },
      });
    }

    // Calculate initial follow-up date for accepted connection (1 day)
    const nextFollowUpDate = followUpCalculatorService.calculateNextFollowUpDate('ACCEPTED_REQUEST');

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
            status: 'ACCEPTED_REQUEST' as ProspectStatus, // Step 1: Use ACCEPTED_REQUEST status
            connectionAcceptedAt: new Date(),
            source: 'MANUAL_CONNECTION',
            // Step 1: Initialize tracking fields
            nextFollowUpDate,
            messagesSentCount: 0,
            messagesReceivedCount: 0,
            totalMessageCount: 0,
            hasReplied: false,
          },
        });

        console.log(`[Webhook] ✅ Created new prospect for manually connected user: ${prospect.fullName} (ID: ${prospect.id})`);
        console.log(`📅 [Step 1] Next follow-up set for: ${nextFollowUpDate?.toISOString() || 'none'}`);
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
      // Prospect exists, update status to ACCEPTED_REQUEST (Step 1: Use new status)
      await prisma.prospect.update({
        where: { id: prospect.id },
        data: {
          status: 'ACCEPTED_REQUEST' as ProspectStatus,
          connectionStatus: 'CONNECTED',
          connectionAcceptedAt: new Date(),
          // Step 1: Set initial follow-up
          nextFollowUpDate,
        },
      });

      // Update ConnectionRequest record
      await prisma.connectionRequest.updateMany({
        where: {
          prospectId: prospect.id,
          status: 'REQUEST_SENT',
        },
        data: {
          status: 'CONNECTED',
          acceptedAt: new Date(),
        },
      });

      console.log(`✅ Connection accepted by ${prospect.fullName} (Prospect ID: ${prospect.id})`);
      console.log(`📅 [Step 1] Next follow-up set for: ${nextFollowUpDate?.toISOString() || 'none'}`);
    }

    // CRITICAL: Check if this connection should go through Soul Scan review first
    // Soul Scan cutoff date: January 13, 2026 at 16:00 UTC
    // Connections accepted after this date should use Soul Scan (requires review before sending)
    const SOUL_SCAN_CUTOFF_DATE = new Date('2026-01-13T16:00:00.000Z');
    const connectionAcceptedAt = prospect.connectionAcceptedAt || new Date();
    const shouldUseSoulScan = connectionAcceptedAt >= SOUL_SCAN_CUTOFF_DATE;

    if (shouldUseSoulScan) {
      console.log(`[Webhook] 🔮 Connection accepted after Soul Scan cutoff date - skipping immediate automation`);
      console.log(`[Webhook] 📋 Soul Scan cron will generate message for review (runs every 15 minutes)`);
      console.log(`[Webhook] ⚠️ Message will NOT be sent automatically - requires user approval via review interface`);
    } else {
      // Trigger automatic message automation IMMEDIATELY (only for connections before cutoff date)
      // Use await to ensure it completes, but with timeout to avoid blocking webhook too long
      try {
        const { connectionMessageAutomationService } = await import('../../services/connection-message-automation.service.js');
        
        console.log(`[Webhook] 🚀 Triggering automatic message automation for prospect ${prospect.id}...`);
        
        // Set a timeout promise to avoid blocking webhook for too long
        const automationPromise = connectionMessageAutomationService.handleConnectionAccepted({
          prospectId: prospect.id,
          tenantId: linkedInAccount.tenantId,
          linkedInAccountId: linkedInAccount.id,
        });

        // Wait up to 30 seconds for automation to complete
        const timeoutPromise = new Promise((_, reject) => 
          setTimeout(() => reject(new Error('Automation timeout')), 30000)
        );

        const result = await Promise.race([automationPromise, timeoutPromise]) as any;
        
        if (result?.success) {
          console.log(`[Webhook] ✅ Message automation completed successfully for prospect ${prospect.id}`);
        } else if (result?.retry) {
          console.log(`[Webhook] ⏳ Message automation will retry later for prospect ${prospect.id}: ${result.reason}`);
        } else {
          console.log(`[Webhook] ⚠️ Message automation skipped for prospect ${prospect.id}: ${result?.reason || 'Unknown'}`);
        }
      } catch (error: any) {
        if (error.message === 'Automation timeout') {
          console.warn(`[Webhook] ⏱️ Message automation timed out for prospect ${prospect.id}, will retry via cron`);
          // Don't fail - cron job will pick it up later
        } else {
          console.error(`[Webhook] ❌ Error triggering message automation for prospect ${prospect.id}:`, error.message);
          // Don't fail webhook - cron job will retry
        }
      }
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
   * Handle connection rejected/declined event
   * Routes closed profiles to PAID InMail flow
   */
  private async handleConnectionRejected(event: UnipileWebhookEvent) {
    console.log('[Webhook] Connection rejected event received');
    
    const connection = event.object;
    const profileUrl = connection?.profile_url || connection?.linkedin_url || connection?.url;
    const linkedInId = connection?.linkedin_id || connection?.urn_id || connection?.id;
    
    if (!profileUrl && !linkedInId) {
      console.log('[Webhook] No profile URL or LinkedIn ID in connection rejected event, skipping');
      return;
    }

    // Find the prospect
    const prospect = await prisma.prospect.findFirst({
      where: {
        OR: [
          ...(profileUrl ? [{ linkedInUrl: { contains: profileUrl } }] : []),
          ...(linkedInId ? [{ linkedInId }] : []),
        ],
      },
    });

    if (!prospect) {
      console.log(`[Webhook] Prospect not found for rejected connection: ${profileUrl || linkedInId}`);
      return;
    }

    // Update prospect and ConnectionRequest
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        status: 'CONNECTION_REQUEST_FAILED',
        connectionStatus: 'REJECTED',
      },
    });

    // Update ConnectionRequest record
    await prisma.connectionRequest.updateMany({
      where: {
        prospectId: prospect.id,
        status: 'REQUEST_SENT',
      },
      data: {
        status: 'REJECTED',
        rejectedAt: new Date(),
      },
    });

    console.log(`[Webhook] ✅ Marked ${prospect.fullName} as REJECTED`);
    console.log(`[Webhook] ${prospect.isOpenProfile ? 'Open' : 'Closed'} profile - will be routed to InMail flow`);
    
    // Note: The InMail automation cron will pick this up and generate/send InMail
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
   * STEP 1: Track sent messages with direction and counts
   */
  private async handleMessageSent(event: UnipileWebhookEvent) {
    const message = event.object;
    const accountId = event.account_id;
    const unipileMessageId = message.message_id || message.id;
    const chatId = message.chat_id || message.thread_id || message.conversation_id;
    const messageText = message.text || message.body || message.content || '';
    const timestamp = message.timestamp || event.timestamp || new Date().toISOString();

    // Find LinkedIn account for context
    const linkedInAccount = await prisma.linkedInAccount.findUnique({
      where: { unipileId: accountId },
    });

    // Try to find prospect by chat_id first, then by message record
    let prospect = null;
    let dbMessage = null;

    // If we have a unipileMessageId, try to find the message record
    if (unipileMessageId) {
      dbMessage = await prisma.message.findUnique({
        where: { unipileMessageId },
        include: { prospect: true },
      });
      
      if (dbMessage) {
        prospect = dbMessage.prospect;
      }
    }

    // If no prospect found via message, try to find by chatId
    if (!prospect && chatId && linkedInAccount) {
      prospect = await prisma.prospect.findFirst({
        where: {
          linkedInAccountId: linkedInAccount.id,
          chatId,
        },
      });
    }

    // If still no prospect, try to find by recent webhook events
    if (!prospect && chatId) {
      const recentWebhook = await prisma.webhookEvent.findFirst({
        where: {
          type: { in: ['message.received', 'MESSAGE_RECEIVED'] },
          payload: {
            path: ['chat_id'],
            equals: chatId,
          },
        },
        orderBy: { createdAt: 'desc' },
      });

      if (recentWebhook && linkedInAccount) {
        const payload = recentWebhook.payload as any;
        const senderProfileUrl = payload?.sender?.profile_url || payload?.from?.profile_url;
        const senderLinkedInId = payload?.sender?.linkedin_id || payload?.from?.linkedin_id;

        if (senderProfileUrl || senderLinkedInId) {
          prospect = await prisma.prospect.findFirst({
            where: {
              linkedInAccountId: linkedInAccount.id,
              OR: [
                ...(senderProfileUrl ? [{ linkedInUrl: senderProfileUrl }] : []),
                ...(senderLinkedInId ? [{ linkedInId: senderLinkedInId }] : []),
              ],
            },
          });
        }
      }
    }

    // Update message record if found
    if (dbMessage) {
      await prisma.message.update({
        where: { id: dbMessage.id },
        data: {
          status: 'SENT' as MessageStatus,
          sentAt: new Date(),
        },
      });
    }

    // If prospect found, update with Step 1 tracking
    if (prospect) {
      // Build thread message entry
      const newThreadMessage: ThreadMessage = {
        id: unipileMessageId || `sent_${Date.now()}`,
        direction: 'SENT',
        text: messageText,
        timestamp,
        senderName: linkedInAccount?.profileName || 'You',
      };

      // Get existing thread and append new message
      const existingThread = (prospect.linkedinThread as ThreadMessage[] | null) || [];
      const updatedThread = [...existingThread, newThreadMessage];

      // Determine new status based on message sequence
      const sentCount = (prospect.messagesSentCount || 0) + 1;
      let newStatus: ProspectStatus | string = prospect.status;
      
      // Only update status if prospect hasn't replied yet
      if (!prospect.hasReplied && prospect.status !== 'REPLIED') {
        if (sentCount === 1) {
          newStatus = 'MESSAGE_1_SENT';
        } else if (sentCount === 2) {
          newStatus = 'MESSAGE_2_SENT';
        } else if (sentCount >= 3) {
          newStatus = 'MESSAGE_3_SENT';
        }
      }

      // Calculate next follow-up date
      const nextFollowUpDate = followUpCalculatorService.calculateNextFollowUpDate(newStatus);

      // STEP 1: Update prospect with sent message tracking
      await prisma.prospect.update({
        where: { id: prospect.id },
        data: {
          status: newStatus as ProspectStatus,
          lastMessageAt: new Date(),
          // New Step 1 fields
          chatId: chatId || prospect.chatId,
          linkedinThread: updatedThread as any,
          lastMessageText: messageText,
          messagesSentCount: { increment: 1 },
          totalMessageCount: { increment: 1 },
          nextFollowUpDate,
        },
      });

      console.log(`📤 [Step 1] Message SENT to ${prospect.fullName}:`, {
        direction: 'SENT',
        status: newStatus,
        messagesSent: sentCount,
        totalMessages: (prospect.totalMessageCount || 0) + 1,
        nextFollowUp: nextFollowUpDate?.toISOString() || 'none',
        chatId,
      });
    }

    // Check if message contains meeting link
    const hasMeetingLink = /meet\.google\.com|zoom\.us|calendly\.com|cal\.com/i.test(messageText);

    if (hasMeetingLink && prospect) {
      // Close AI chat if meeting link is sent
      try {
        const meetingLinkMatch = messageText.match(/(https?:\/\/[^\s]*(?:meet\.google\.com|zoom\.us|calendly\.com|cal\.com)[^\s]*)/i);
        const meetingLink = meetingLinkMatch ? meetingLinkMatch[1] : messageText;

        const chat = await prisma.aIChat.findFirst({
          where: {
            prospectId: prospect.id,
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
              prospectRepliedAt: new Date(),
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

  /**
   * Get conversation thread for a prospect
   * Returns the full LinkedIn conversation history
   */
  async getConversationThread(prospectId: string): Promise<ThreadMessage[]> {
    const prospect = await prisma.prospect.findUnique({
      where: { id: prospectId },
      select: { linkedinThread: true },
    });

    return (prospect?.linkedinThread as unknown as ThreadMessage[] | null) || [];
  }

  /**
   * Get message statistics for a prospect
   */
  async getMessageStats(prospectId: string) {
    const prospect = await prisma.prospect.findUnique({
      where: { id: prospectId },
      select: {
        messagesSentCount: true,
        messagesReceivedCount: true,
        totalMessageCount: true,
        hasReplied: true,
        lastMessageText: true,
        lastMessageAt: true,
        lastContactedByProspectAt: true,
        nextFollowUpDate: true,
        chatId: true,
      },
    });

    return prospect;
  }
}

export const unipileWebhookService = new UnipileWebhookService();
