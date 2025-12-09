import { prisma } from '../../db/prisma/client.js';
import type { ProspectStatus, ConversationStatus, MessageStatus } from '../../types/prisma.js';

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

    // Update prospect status to REPLIED
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        status: 'REPLIED' as ProspectStatus,
        repliedAt: new Date(),
        lastMessageAt: new Date(),
      },
    });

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

    const prospect = await prisma.prospect.findFirst({
      where: {
        linkedInAccountId: linkedInAccount.id,
        status: 'CONNECTION_PENDING',
        OR: [{ linkedInUrl: profileUrl }, ...(linkedInId ? [{ linkedInId }] : [])],
      },
    });

    if (!prospect) {
      console.log('Prospect not found for connection acceptance');
      return;
    }

    // Update prospect status
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        status: 'CONNECTED' as ProspectStatus,
        connectionAcceptedAt: new Date(),
      },
    });

    console.log(`✅ Connection accepted by ${prospect.fullName}`);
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

    console.log(`✅ Message sent confirmation received`);
  }
}

export const unipileWebhookService = new UnipileWebhookService();
