import { prisma } from '../../db/prisma/client.js';

interface SendMessageOptions {
  chatId: string;
  message: string;
  tenantId: string;
}

class MessagesService {
  /**
   * Send a message via Unipile API
   */
  
  async sendMessage(options: SendMessageOptions): Promise<any> {
    const { chatId, message, tenantId } = options;

    try {
      // Get the tenant's LinkedIn account
      const linkedInAccount = await prisma.linkedInAccount.findFirst({
        where: {
          tenantId,
          isActive: true,
          status: 'OK',
        },
        orderBy: { createdAt: 'desc' },
      });

      if (!linkedInAccount) {
        throw new Error(
          'No active LinkedIn account found. Please connect your LinkedIn account first.',
        );
      }

      const accountId = linkedInAccount.unipileId;
      const unipileAccessToken = process.env.UNIPILE_ACCESS_TOKEN;
      const unipileDsn = process.env.UNIPILE_DSN;

      if (!unipileAccessToken) {
        throw new Error('UNIPILE_ACCESS_TOKEN not configured in environment variables');
      }

      if (!unipileDsn) {
        throw new Error('UNIPILE_DSN not configured in environment variables');
      }

      const baseUrl = `https://${unipileDsn}`;

      console.log('📤 Sending message via Unipile:', {
        accountId,
        chatId,
        messageLength: message.length,
        baseUrl,
      });

      // ✅ CORRECT ENDPOINT: POST /api/v1/chats/{chat_id}/messages
      const endpoint = `${baseUrl}/api/v1/chats/${chatId}/messages`;

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'X-API-KEY': unipileAccessToken, // ✅ Use X-API-KEY header
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          account_id: accountId,
          text: message,
        }),
      });

      const responseText = await response.text();

      if (!response.ok) {
        let errorData;
        try {
          errorData = JSON.parse(responseText);
        } catch {
          errorData = { message: responseText };
        }

        console.error('❌ Unipile API error:', {
          endpoint,
          status: response.status,
          statusText: response.statusText,
          error: errorData,
        });

        throw new Error(
          `Failed to send message: ${response.status} - ${errorData.message || errorData.error || errorData.title || response.statusText}`,
        );
      }

      const result = JSON.parse(responseText);

      console.log('✅ Message sent successfully:', {
        chatId,
        messageId: result.id || result.message_id,
      });

      // Optionally: Create a Message record in your database
      try {
        const webhooks = await prisma.webhookEvent.findMany({
          orderBy: { createdAt: 'desc' },
          take: 100,
        });

        const chatWebhook = webhooks.find((w: any) => {
          const payload = w.payload as any;
          return payload?.chat_id === chatId;
        });

        if (chatWebhook) {
          const payload = chatWebhook.payload as any;
          const attendeeId = payload.attendees?.[0]?.attendee_provider_id;

          const prospect = await prisma.prospect.findFirst({
            where: {
              tenantId,
              OR: [{ linkedInId: attendeeId }, { linkedInUrl: { contains: attendeeId } }],
            },
          });

          if (prospect) {
            await prisma.message.create({
              data: {
                prospectId: prospect.id,
                linkedInAccountId: linkedInAccount.id,
                body: message,
                sequence: 0,
                status: 'SENT',
                scheduledFor: new Date(),
                sentAt: new Date(),
                unipileMessageId: result.id || result.message_id,
              },
            });

            console.log('✅ Message record created in database');
          }
        }
      } catch (dbError) {
        console.warn('⚠️ Could not create message record in database:', dbError);
      }

      return result;
    } catch (error: any) {
      console.error('❌ Error sending message:', error);
      throw error;
    }
  }

  /**
   * Get message history for a chat
   */
  async getMessageHistory(chatId: string, limit: number = 50): Promise<any[]> {
    try {
      const webhooks = await prisma.webhookEvent.findMany({
        orderBy: { createdAt: 'asc' },
        take: 1000,
      });

      const chatMessages = webhooks
        .filter((w: any) => {
          const payload = w.payload as any;
          return payload?.chat_id === chatId;
        })
        .slice(-limit);

      return chatMessages;
    } catch (error: any) {
      console.error('❌ Error fetching message history:', error);
      throw error;
    }
  }

  /**
   * Get all active chats for a tenant
   */
  async getActiveChats(tenantId: string): Promise<any[]> {
    try {
      const webhooks = await prisma.webhookEvent.findMany({
        where: {
          source: 'UNIPILE',
          type: 'message.received',
        },
        orderBy: { createdAt: 'desc' },
        take: 500,
      });

      const chatMap = new Map<string, any>();

      webhooks.forEach((webhook) => {
        const payload = webhook.payload as any;
        const chatId = payload?.chat_id;

        if (chatId && !chatMap.has(chatId)) {
          chatMap.set(chatId, {
            chatId,
            participantName: payload.attendees?.[0]?.attendee_name || 'Unknown',
            participantTitle: payload.attendees?.[0]?.attendee_specifics?.occupation || '',
            lastMessage: payload.message,
            lastMessageAt: payload.timestamp || webhook.createdAt,
            messageCount: 1,
          });
        } else if (chatId) {
          const existing = chatMap.get(chatId);
          existing.messageCount++;
        }
      });

      return Array.from(chatMap.values()).sort(
        (a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime(),
      );
    } catch (error: any) {
      console.error('❌ Error fetching active chats:', error);
      throw error;
    }
  }
}

export const messagesService = new MessagesService();
