// auto-message.service.ts
import { prisma } from '../../db/prisma/client.js';
import { messagesService } from '../messages/message.service.js';

interface SendResult {
  processed: number;
  successCount: number;
  errorCount: number;
  errors: Array<{ linkedInId: string; error: string }>;
  message?: string;
}

class AutoMessageService {
  /**
   * Process new followers and send welcome messages
   */
  async processNewFollowers(tenantId: string): Promise<SendResult> {
    console.log('[processNewFollowers] Starting for tenant:', tenantId);

    const linkedInAccount = await prisma.linkedInAccount.findFirst({
      where: { tenantId, isActive: true },
      include: { welcomeMessage: true },
    });

    if (!linkedInAccount) {
      throw new Error('No active LinkedIn account found');
    }

    if (!linkedInAccount.welcomeMessage?.message) {
      throw new Error('No welcome message configured');
    }

    // Get connections that haven't received a welcome message
    const connections = await prisma.connection.findMany({
      where: {
        linkedInAccountId: linkedInAccount.id,
        welcomeMessageSent: false,
      },
      take: 50, // Process in batches
    });

    return this.sendMessageToConnections(
      tenantId,
      connections,
      linkedInAccount.welcomeMessage.message,
    );
  }

  /**
   * Send a custom message to all followers who haven't received a welcome message
   */
  async sendMessageToAllFollowers(tenantId: string, message: string): Promise<SendResult> {
    console.log('[sendMessageToAllFollowers] Starting for tenant:', tenantId);

    const linkedInAccount = await prisma.linkedInAccount.findFirst({
      where: { tenantId, isActive: true },
    });

    if (!linkedInAccount) {
      throw new Error('No active LinkedIn account found');
    }

    // Get connections without welcome messages
    const connections = await prisma.connection.findMany({
      where: {
        linkedInAccountId: linkedInAccount.id,
        welcomeMessageSent: false,
      },
      take: 50, // Batch limit
    });

    if (connections.length === 0) {
      return {
        processed: 0,
        successCount: 0,
        errorCount: 0,
        errors: [],
        message: 'No followers to send messages to',
      };
    }

    return this.sendMessageToConnections(tenantId, connections, message);
  }

  /**
   * Send message to a list of connections using the messages service
   */
  private async sendMessageToConnections(
    tenantId: string,
    connections: any[],
    message: string,
  ): Promise<SendResult> {
    const result: SendResult = {
      processed: 0,
      successCount: 0,
      errorCount: 0,
      errors: [],
    };

    for (const connection of connections) {
      result.processed++;

      try {
        // Use the existing sendMessage service
        await messagesService.sendMessage({
          messageId: connection.conversationId,
          message,
          tenantId,
        });

        // Mark as sent in database
        await prisma.connection.update({
          where: { id: connection.id },
          data: {
            welcomeMessageSent: true,
            welcomeMessageSentAt: new Date(),
          },
        });

        result.successCount++;
        console.log(`✅ Message sent to ${connection.linkedInId}`);
      } catch (error: any) {
        result.errorCount++;
        result.errors.push({
          linkedInId: connection.linkedInId,
          error: error.message || 'Unknown error',
        });
        console.error(`❌ Failed to send to ${connection.linkedInId}:`, error.message);
      }

      // Add delay to avoid rate limiting (1-2 seconds between messages)
      await this.delay(1000 + Math.random() * 1000);
    }

    return result;
  }

  /**
   * Send a message to a specific individual
   */
  async sendIndividualMessage(params: {
    tenantId: string;
    linkedInId: string;
    conversationId: string;
    message: string;
  }): Promise<any> {
    console.log('[sendIndividualMessage] Sending to:', params.linkedInId);

    // Use the existing sendMessage service
    const result = await messagesService.sendMessage({
      messageId: params.conversationId,
      message: params.message,
      tenantId: params.tenantId,
    });

    // Update the connection record
    const linkedInAccount = await prisma.linkedInAccount.findFirst({
      where: { tenantId: params.tenantId, isActive: true },
    });

    if (linkedInAccount) {
      await prisma.connection.updateMany({
        where: {
          linkedInAccountId: linkedInAccount.id,
          conversationId: params.conversationId,
        },
        data: {
          welcomeMessageSent: true,
          welcomeMessageSentAt: new Date(),
        },
      });
    }

    return result;
  }

  /**
   * Helper function to add delay
   */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

export const autoMessageService = new AutoMessageService();
