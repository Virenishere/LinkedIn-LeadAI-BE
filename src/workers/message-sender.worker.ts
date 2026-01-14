import { Worker, Job } from 'bullmq';
import { redisConnection } from '../config/redis.js';
import { prisma } from '../db/prisma/client.js';
import { SendMessageJobData } from '../queues/message-sender.queue.js';
import { enqueueFollowUpSchedule } from '../queues/follow-up-scheduler.queue.js';
import { messagesService } from '../modules/messages/message.service.js';

/**
 * Get human-like delay between messages (1-3 minutes)
 * Makes automation feel more natural, not bot-like
 */
function getHumanLikeDelay(): number {
  const minDelay = 60 * 1000; // 1 minute
  const maxDelay = 3 * 60 * 1000; // 3 minutes
  return Math.floor(Math.random() * (maxDelay - minDelay + 1)) + minDelay;
}

export const messageSenderWorker = new Worker(
  'message-sender',
  async (job: Job<SendMessageJobData>) => {
    const { prospectId, tenantId, messageStage, messageContent, profileUrl, triggeredBy } = job.data;
    
    console.log(`[Message Sender Worker] Sending message ${messageStage} to prospect: ${prospectId}`);
    
    // Add human-like delay before sending (1-3 minutes)
    // This makes the automation feel more natural
    const preSendDelay = getHumanLikeDelay();
    console.log(`[Message Sender Worker] Adding human-like delay: ${Math.round(preSendDelay / 1000)}s before send`);
    await new Promise(resolve => setTimeout(resolve, preSendDelay));
    
    // Fetch prospect and check current state
    const prospect = await prisma.prospect.findUnique({
      where: { id: prospectId },
      include: { linkedInAccount: true },
    });
    
    if (!prospect) {
      throw new Error(`Prospect not found: ${prospectId}`);
    }
    
    // Get LinkedIn account ID
    let linkedInAccountId = prospect.linkedInAccountId;
    if (!linkedInAccountId && prospect.linkedInAccount) {
      linkedInAccountId = prospect.linkedInAccount.id;
    }
    
    // If still no account, try to find one for the tenant
    if (!linkedInAccountId) {
      const account = await prisma.linkedInAccount.findFirst({
        where: {
          tenantId,
          isActive: true,
          status: 'OK',
        },
        orderBy: { createdAt: 'desc' },
      });
      
      if (account) {
        linkedInAccountId = account.id;
      } else {
        throw new Error(`No active LinkedIn account found for tenant ${tenantId}`);
      }
    }
    
    // Double-check automation isn't paused
    if (prospect.pausedAutomation) {
      console.log(`[Message Sender Worker] Automation paused, skipping send: ${prospectId}`);
      return { status: 'SKIPPED', reason: 'Automation paused' };
    }
    
    // Double-check prospect hasn't replied
    if (prospect.hasReplied) {
      console.log(`[Message Sender Worker] Prospect replied, skipping send: ${prospectId}`);
      return { status: 'SKIPPED', reason: 'Prospect replied' };
    }
    
    try {
      // Find conversation_id for this prospect
      let conversationId = prospect.chatId;
      
      if (!conversationId) {
        // Try to find from webhooks
        const webhooks = await prisma.webhookEvent.findMany({
          where: {
            source: 'UNIPILE',
            type: {
              in: ['message.received', 'MESSAGE_RECEIVED', 'message.sent', 'MESSAGE_SENT', 'conversation.created', 'CONVERSATION_CREATED'],
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 500,
        });

        for (const webhook of webhooks) {
          const payload = webhook.payload as any;
          const object = payload?.object || payload?.data || payload;
          const attendees = object?.attendees || payload?.attendees || [];
          
          const matches = attendees.some((a: any) => 
            a?.attendee_provider_id === prospect.linkedInId ||
            a?.attendee_id === prospect.linkedInId ||
            a?.id === prospect.linkedInId ||
            (prospect.linkedInUrl && a?.attendee_profile_url?.includes(prospect.linkedInUrl))
          );

          if (matches) {
            conversationId = object?.conversation_id || 
                            payload?.conversation_id ||
                            object?.chat_id ||
                            payload?.chat_id;
            if (conversationId) break;
          }
        }
      }

      if (!conversationId) {
        throw new Error(`No conversation_id found for prospect ${prospectId}. Cannot send message.`);
      }

      // Use simple send message API
      console.log(`[Message Sender Worker] Sending message via /api/v1/messages/send API...`);
      await messagesService.sendMessage({
        messageId: conversationId,
        message: messageContent,
        tenantId,
      });
      
      console.log(`[Message Sender Worker] Message ${messageStage} sent successfully to: ${prospect.fullName}`);
      
      // Determine next stage
      let nextStage: string;
      let nextLeadStatus = prospect.leadStatus;
      
      if (messageStage === 1) {
        nextStage = 'MESSAGE_1_SENT';
      } else if (messageStage === 2) {
        nextStage = 'MESSAGE_2_SENT';
      } else if (messageStage === 3) {
        nextStage = 'MESSAGE_3_SENT';
        
        // After Message 3, apply LTFU classification if not already set
        if (prospect.leadStatus === 'UNQUALIFIED') {
          // System doesn't know - flag for review
          nextLeadStatus = 'REVIEW';
          nextStage = 'MANUAL_REVIEW';
        }
      } else {
        // LTFU message
        nextStage = 'LTFU_ACTIVE';
      }
      
      // Update prospect
      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          followUpStage: nextStage as any,
          messageSequence: typeof messageStage === 'number' ? messageStage : prospect.messageSequence,
          lastMessageSentAt: new Date(),
          lastMessageAt: new Date(),
          messagesSentCount: { increment: 1 },
          totalMessageCount: { increment: 1 },
          failedAttempts: 0, // Reset on success
          lastFailureReason: null,
          leadStatus: nextLeadStatus as any,
          scheduledJobId: null, // Clear scheduled job
          // Update sent flags
          ...(messageStage === 1 && { sentFirstMessage: true, firstMessageSentAt: new Date() }),
          ...(messageStage === 2 && { sentSecondMessage: true, secondMessageSentAt: new Date() }),
          ...(messageStage === 3 && { sentThirdMessage: true, thirdMessageSentAt: new Date() }),
        },
      });
      
      // Log success event
      await prisma.leadAutomationEvent.create({
        data: {
          prospectId,
          eventType: 'MESSAGE_SENT',
          fromStage: prospect.followUpStage as any,
          toStage: nextStage as any,
          executedAt: new Date(),
          jobId: job.id,
          triggeredBy,
          success: true,
          eventData: {
            messageStage,
            messageId: result.messageId,
          },
        },
      });
      
      // If not in review state, schedule next follow-up
      if (nextStage !== 'MANUAL_REVIEW') {
        await enqueueFollowUpSchedule({
          prospectId,
          tenantId,
          currentStage: nextStage as any,
          leadStatus: nextLeadStatus as any,
          triggeredBy: 'MESSAGE_SENT',
        });
      } else {
        console.log(`[Message Sender Worker] Flagged for review: ${prospectId}`);
      }
      
      return {
        status: 'SUCCESS',
        messageStage,
        nextStage,
        sentAt: new Date().toISOString(),
      };
      
    } catch (error: any) {
      console.error(`[Message Sender Worker] Failed to send message ${messageStage} to ${prospect.fullName}:`, error.message);
      
      // Increment failure count
      const failedAttempts = prospect.failedAttempts + 1;
      
      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          failedAttempts,
          lastFailureReason: error.message,
        },
      });
      
      // Log failure event
      await prisma.leadAutomationEvent.create({
        data: {
          prospectId,
          eventType: 'MESSAGE_FAILED',
          fromStage: prospect.followUpStage as any,
          executedAt: new Date(),
          jobId: job.id,
          triggeredBy,
          success: false,
          errorMessage: error.message,
          retryCount: job.attemptsMade,
          eventData: {
            messageStage,
            failedAttempts,
          },
        },
      });
      
      // Re-throw to trigger BullMQ retry
      throw error;
    }
  },
  {
    connection: redisConnection,
    concurrency: 3, // Limit concurrency to respect LinkedIn rate limits
    limiter: {
      max: 10, // Max 10 messages
      duration: 60000, // Per minute (human-like rate limiting)
    },
  }
);

messageSenderWorker.on('completed', (job) => {
  console.log(`[Message Sender Worker] Job ${job.id} completed:`, job.returnvalue);
});

messageSenderWorker.on('failed', async (job, err) => {
  console.error(`[Message Sender Worker] Job ${job?.id} failed after ${job?.attemptsMade} attempts:`, err.message);
  
  // If max attempts reached, flag for manual review
  if (job && job.attemptsMade >= 3) {
    const data = job.data as SendMessageJobData;
    await prisma.prospect.update({
      where: { id: data.prospectId },
      data: {
        reviewRequired: true,
        followUpStage: 'MANUAL_REVIEW',
      },
    });
    console.log(`[Message Sender Worker] Flagged prospect for manual review after max retries: ${data.prospectId}`);
  }
});

console.log('✅ Message Sender Worker started');
