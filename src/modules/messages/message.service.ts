import { prisma } from '../../db/prisma/client.js';
import { unipile, unipileConfig } from '../../config/unipile.js';
import axios from 'axios';
import { linkedinService } from '../linkedin/linkedin.service.js';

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

      // Normalize baseUrl: add https:// if missing, remove trailing slash
      let baseUrl = unipileDsn;
      if (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://')) {
        baseUrl = `https://${baseUrl}`;
      }
      baseUrl = baseUrl.replace(/\/$/, '');

      console.log('📤 Sending message via Unipile:', {
        accountId,
        chatId,
        messageLength: message.length,
        baseUrl,
      });

      // First, try to get conversation_id from webhook events if chatId is not a conversation_id
      let conversationId = chatId;
      let threadId = chatId;
      let foundConversationId = false;
      
      // Try to find conversation_id from webhook events (check multiple webhook types)
      try {
        const webhooks = await prisma.webhookEvent.findMany({
          where: {
            source: 'UNIPILE',
            type: { 
              in: [
                'message.received', 
                'MESSAGE_RECEIVED',
                'message.sent',
                'MESSAGE_SENT',
                'conversation.created',
                'CONVERSATION_CREATED'
              ] 
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 500, // Check more webhooks
        });

        // Try to find by chat_id, conversation_id, or thread_id
        // Check multiple webhook structures and field names
        const chatWebhook = webhooks.find((w: any) => {
          const payload = w.payload as any;
          const object = payload?.object || payload?.data || payload;
          const accountIdMatch = payload?.account_id === accountId || object?.account_id === accountId;
          
          // Check various ID fields in different locations
          const idMatches = (
            object?.chat_id === chatId ||
            object?.conversation_id === chatId ||
            object?.thread_id === chatId ||
            object?.id === chatId ||
            payload?.chat_id === chatId ||
            payload?.conversation_id === chatId ||
            payload?.thread_id === chatId ||
            payload?.id === chatId ||
            // Check nested structures
            object?.message?.chat_id === chatId ||
            object?.message?.conversation_id === chatId ||
            object?.message?.thread_id === chatId ||
            object?.conversation?.id === chatId ||
            object?.conversation?.chat_id === chatId ||
            // Check sender/receiver structures
            object?.sender?.id === chatId ||
            object?.receiver?.id === chatId
          );
          
          // Match if IDs match AND account matches (if account info is present)
          return idMatches && (!accountId || accountIdMatch || !payload?.account_id);
        });

        if (chatWebhook) {
          const payload = chatWebhook.payload as any;
          const object = payload?.object || payload;
          
          // Try to extract conversation_id from various fields
          conversationId = 
            object?.conversation_id || 
            payload?.conversation_id ||
            object?.thread_id ||
            payload?.thread_id ||
            object?.chat_id ||
            payload?.chat_id ||
            chatId;
            
          threadId = 
            object?.thread_id ||
            payload?.thread_id ||
            object?.conversation_id ||
            payload?.conversation_id ||
            chatId;
            
          foundConversationId = conversationId !== chatId;
          
          console.log('📋 Found conversation details from webhook:', {
            chatId,
            conversationId,
            threadId,
            webhookType: chatWebhook.type,
            foundConversationId,
            payloadKeys: Object.keys(object || payload),
          });
        } else {
          console.warn('⚠️ No webhook found matching chatId:', chatId);
          console.log('💡 Available webhook chat_ids (last 10):', 
            webhooks.slice(0, 10).map((w: any) => {
              const payload = w.payload as any;
              const object = payload?.object || payload;
              return {
                type: w.type,
                chat_id: object?.chat_id || payload?.chat_id,
                conversation_id: object?.conversation_id || payload?.conversation_id,
                thread_id: object?.thread_id || payload?.thread_id,
              };
            })
          );
        }
      } catch (webhookError) {
        console.warn('⚠️ Could not fetch webhook data:', webhookError);
      }

      let result: any = null;
      let lastError: any = null;

      // Try Unipile SDK first if available
      if (unipile) {
        try {
          console.log('🔄 Trying Unipile SDK...');
          console.log('   SDK object keys:', Object.keys(unipile));
          
          // Try multiple SDK method signatures
          const sdkMethods = [
            {
              name: 'messaging.sendMessage (with chat_id)',
              method: async () => await (unipile as any).messaging?.sendMessage({
                account_id: accountId,
                chat_id: chatId,
                text: message,
              }),
            },
            {
              name: 'messaging.sendMessage (with conversation_id)',
              method: async () => await (unipile as any).messaging?.sendMessage({
                account_id: accountId,
                conversation_id: conversationId,
                text: message,
              }),
            },
            {
              name: 'messaging.send (with chat_id)',
              method: async () => await (unipile as any).messaging?.send?.({
                account_id: accountId,
                chat_id: chatId,
                text: message,
              }),
            },
            {
              name: 'request.post (direct API call via SDK)',
              method: async () => {
                // Use SDK's request method to make direct API call
                const requestMethod = (unipile as any).request;
                if (requestMethod && typeof requestMethod.post === 'function') {
                  return await requestMethod.post('/api/v1/messaging/send', {
                    account_id: accountId,
                    chat_id: chatId,
                    text: message,
                  });
                }
                throw new Error('request.post not available');
              },
            },
            {
              name: 'request.post (with conversation_id)',
              method: async () => {
                const requestMethod = (unipile as any).request;
                if (requestMethod && typeof requestMethod.post === 'function') {
                  return await requestMethod.post('/api/v1/messaging/send', {
                    account_id: accountId,
                    conversation_id: conversationId,
                    text: message,
                  });
                }
                throw new Error('request.post not available');
              },
            },
          ];

          for (const { name, method } of sdkMethods) {
            try {
              console.log(`   Trying ${name}...`);
              const sdkResult = await method();
              if (sdkResult) {
                result = sdkResult;
                console.log(`✅ Message sent via Unipile SDK (${name})`);
                break;
              }
            } catch (sdkError: any) {
              console.warn(`   ${name} failed:`, sdkError.message);
            }
          }
        } catch (sdkError: any) {
          console.warn('⚠️ Unipile SDK failed:', sdkError.message);
        }
      }

      // If SDK didn't work, try using LinkedIn service method (proven to work)
      if (!result) {
        console.log('🔄 Trying LinkedIn service sendMessage method...');
        try {
          // Try with conversation_id from webhook first
          result = await linkedinService.sendMessage({
            tenantId,
            conversationId: conversationId,
            text: message,
          });
          console.log('✅ Message sent via LinkedIn service (conversation_id from webhook)');
        } catch (linkedinServiceError: any) {
          const errorStatus = linkedinServiceError.response?.status;
          const errorData = linkedinServiceError.response?.data || { message: linkedinServiceError.message };
          
          console.warn('⚠️ LinkedIn service failed with conversation_id:', {
            status: errorStatus,
            error: errorData,
            conversationId,
            chatId,
          });
          
          // Only try chatId if conversationId was different (from webhook lookup)
          if (foundConversationId && conversationId !== chatId) {
            console.log('🔄 Trying with original chatId as fallback...');
            try {
              result = await linkedinService.sendMessage({
                tenantId,
                conversationId: chatId,
                text: message,
              });
              console.log('✅ Message sent via LinkedIn service (chatId)');
            } catch (chatIdError: any) {
              console.warn('⚠️ LinkedIn service also failed with chatId:', {
                status: chatIdError.response?.status,
                error: chatIdError.response?.data || { message: chatIdError.message },
              });
              lastError = {
                endpoint: 'LinkedIn service (both conversation_id and chatId)',
                status: errorStatus || chatIdError.response?.status,
                error: errorData,
              };
            }
          } else {
            // conversationId was same as chatId, so no point trying again
            lastError = {
              endpoint: 'LinkedIn service',
              status: errorStatus,
              error: errorData,
            };
          }
        }
      }

      // If LinkedIn service didn't work, try direct API calls
      if (!result) {
        // Build API URL exactly like LinkedIn service does
        let apiUrl = unipileConfig.dsn;
        if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
          apiUrl = `https://${apiUrl}`;
        }
        apiUrl = apiUrl.replace(/\/$/, '');
        
        const triedEndpoints: Array<{ name: string; status?: number; error?: any }> = [];
        
        // Try multiple endpoint formats - Unipile API might use different paths
        const endpoints = [
          {
            url: `${apiUrl}/api/v1/messages`,
            body: { account_id: accountId, conversation_id: conversationId, text: message },
            name: 'messages endpoint (conversation_id)',
          },
          {
            url: `${apiUrl}/api/v1/messages`,
            body: { account_id: accountId, conversation_id: chatId, text: message },
            name: 'messages endpoint (chatId)',
          },
          {
            url: `${apiUrl}/api/v1/conversations/${conversationId}/messages`,
            body: { account_id: accountId, text: message },
            name: 'conversations/{id}/messages (conversation_id)',
          },
          {
            url: `${apiUrl}/api/v1/conversations/${chatId}/messages`,
            body: { account_id: accountId, text: message },
            name: 'conversations/{id}/messages (chatId)',
          },
          {
            url: `${apiUrl}/api/v1/linkedin/message`,
            body: { account_id: accountId, conversation_id: conversationId, text: message },
            name: 'linkedin/message (conversation_id)',
          },
          {
            url: `${apiUrl}/api/v1/linkedin/message`,
            body: { account_id: accountId, conversation_id: chatId, text: message },
            name: 'linkedin/message (chatId)',
          },
          {
            url: `${apiUrl}/api/v1/accounts/${accountId}/messages`,
            body: { conversation_id: conversationId, text: message },
            name: 'accounts/{id}/messages (conversation_id)',
          },
          {
            url: `${apiUrl}/api/v1/accounts/${accountId}/conversations/${conversationId}/messages`,
            body: { text: message },
            name: 'accounts/{id}/conversations/{id}/messages',
          },
        ];

        for (const endpoint of endpoints) {
          try {
            console.log(`🔄 Trying ${endpoint.name}`);
            console.log(`   URL: ${endpoint.url}`);
            console.log(`   Body:`, JSON.stringify(endpoint.body, null, 2));
            
            const response = await axios.post(
              endpoint.url,
              endpoint.body,
              {
                headers: {
                  'X-API-KEY': unipileAccessToken,
                  'Content-Type': 'application/json',
                },
                timeout: 30000,
              }
            );

            if (response.data) {
              result = response.data;
              console.log(`✅ Message sent successfully via ${endpoint.name}`, {
                chatId,
                messageId: result.id || result.message_id,
              });
              break; // Success, exit loop
            }
          } catch (fetchError: any) {
            const status = fetchError.response?.status;
            const errorData = fetchError.response?.data || { message: fetchError.message };
            
            console.warn(`⚠️ ${endpoint.name} failed:`, {
              status,
              statusText: fetchError.response?.statusText,
              error: errorData,
              url: endpoint.url,
            });
            
            triedEndpoints.push({
              name: endpoint.name,
              status,
              error: errorData,
            });
            
            lastError = {
              endpoint: endpoint.name,
              status,
              error: errorData,
            };
          }
        }
        
        // If still no result, log all attempts
        if (!result) {
          console.error('❌ All endpoint attempts failed. Tried:', triedEndpoints);
        }
      }

      if (!result) {
        // All endpoints failed - provide detailed error
        const errorDetails = lastError?.error || {};
        const errorStatus = lastError?.status;
        
        let errorMessage = `Failed to send message to conversation "${chatId}".\n\n`;
        
        if (errorStatus === 404) {
          errorMessage += `❌ Error 404: The conversation_id "${chatId}" was not found.\n\n`;
          errorMessage += `Possible causes:\n`;
          errorMessage += `1. The chatId "${chatId}" is not a valid Unipile conversation_id\n`;
          errorMessage += `2. The conversation may have been deleted or doesn't exist\n`;
          errorMessage += `3. The chatId format might be incorrect (should match Unipile's format)\n\n`;
          errorMessage += `💡 Solution: Check your webhook events to find the correct conversation_id:\n`;
          errorMessage += `   SELECT payload->>'conversation_id' as conversation_id,\n`;
          errorMessage += `          payload->>'chat_id' as chat_id,\n`;
          errorMessage += `          payload->>'thread_id' as thread_id\n`;
          errorMessage += `   FROM "WebhookEvent"\n`;
          errorMessage += `   WHERE source = 'UNIPILE'\n`;
          errorMessage += `   AND (payload->>'chat_id' = '${chatId}' OR payload->>'conversation_id' = '${chatId}')\n`;
          errorMessage += `   ORDER BY "createdAt" DESC\n`;
          errorMessage += `   LIMIT 1;\n\n`;
        } else if (errorStatus === 403 || errorStatus === 401) {
          errorMessage += `❌ Error ${errorStatus}: Authentication or permission issue.\n\n`;
          errorMessage += `Please verify:\n`;
          errorMessage += `1. Your UNIPILE_ACCESS_TOKEN is valid\n`;
          errorMessage += `2. Your Unipile account has messaging permissions\n`;
          errorMessage += `3. The account is active and connected\n`;
        } else {
          errorMessage += `❌ Error ${errorStatus || 'Unknown'}: ${errorDetails.message || JSON.stringify(errorDetails)}\n\n`;
        }
        
        errorMessage += `Debug Info:\n`;
        errorMessage += `- chatId: ${chatId}\n`;
        errorMessage += `- conversationId (from webhook): ${conversationId}\n`;
        errorMessage += `- threadId (from webhook): ${threadId}\n`;
        errorMessage += `- accountId: ${accountId}\n`;
        errorMessage += `- foundConversationId: ${foundConversationId}\n`;
        
        console.error('❌ All message endpoints failed:', {
          chatId,
          conversationId,
          threadId,
          accountId,
          foundConversationId,
          baseUrl,
          lastError,
        });
        
        throw new Error(errorMessage);
      }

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
