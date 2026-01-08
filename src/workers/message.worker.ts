import { Worker, Job } from 'bullmq';
import { redisConnection, onRedisConnected } from '../config/redis.js';
import { prisma } from '../db/prisma/client.js';
import { unipile } from '../config/unipile.js';
import type { MessageStatus, ProspectStatus } from '../types/prisma.js';

/**
 * Message Worker
 * Processes message sending jobs
 */

// Track if Redis error has been logged to avoid spam
let messageWorkerErrorLogged = false;

interface MessageJob {
  messageId: string;
  tenantId: string;
}

const messageWorker = new Worker<MessageJob>(
  'message',
  async (job: Job<MessageJob>) => {
    console.log(`[Message Worker] Processing job ${job.id}`);

    const { messageId, tenantId } = job.data;

    try {
      // Get message with related data
      const message = await prisma.message.findFirst({
        where: {
          id: messageId,
          prospect: {
            tenantId,
          },
        },
        include: {
          prospect: true,
          linkedInAccount: true,
        },
      });

      if (!message) {
        throw new Error('Message not found');
      }

      // Check if prospect has replied (if so, don't send)
      if (message.prospect.status === 'REPLIED') {
        await prisma.message.update({
          where: { id: messageId },
          data: {
            status: 'CANCELLED' as MessageStatus,
            errorMessage: 'Prospect already replied',
          },
        });
        return { cancelled: true, reason: 'Prospect replied' };
      }

      // Check if message is still scheduled
      if (message.status !== 'SCHEDULED' && message.status !== 'PENDING') {
        console.log(`Message ${messageId} status is ${message.status}, skipping`);
        return { skipped: true, status: message.status };
      }

      if (!unipile) {
        throw new Error('Unipile client not configured');
      }

      // Update status to SENDING
      await prisma.message.update({
        where: { id: messageId },
        data: { status: 'SENDING' as MessageStatus },
      });

      // Send message via Unipile
      // TODO: Replace with actual Unipile API call
      // Example: const result = await unipile.sendMessage({ account_id: ..., recipient_id: ..., message: ... });
      const result: any = {
        message_id: `msg_${Date.now()}`,
        id: `msg_${Date.now()}`,
      };

      // Update message status
      await prisma.message.update({
        where: { id: messageId },
        data: {
          status: 'SENT' as MessageStatus,
          sentAt: new Date(),
          unipileMessageId: result.message_id || result.id,
        },
      });

      // Update prospect status based on sequence
      const prospectStatus =
        message.sequence === 1
          ? 'MESSAGE_1_SENT'
          : message.sequence === 2
          ? 'MESSAGE_2_SENT'
          : 'MESSAGE_3_SENT';

      await prisma.prospect.update({
        where: { id: message.prospectId },
        data: {
          status: prospectStatus as ProspectStatus,
          lastMessageAt: new Date(),
        },
      });

      // Update daily account usage
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      await prisma.dailyAccountUsage.upsert({
        where: {
          linkedInAccountId_date: {
            linkedInAccountId: message.linkedInAccountId,
            date: today,
          },
        },
        create: {
          linkedInAccountId: message.linkedInAccountId,
          date: today,
          connectionsSent: 0,
          inMailsSent: 0, // TODO: Detect if this is an InMail (sent to non-connection)
          messagesSent: 1,
        },
        update: {
          messagesSent: { increment: 1 },
        },
      });

      // Log usage
      await logMessageUsage(tenantId);

      console.log(`[Message Worker] Job ${job.id} completed: Message sent`);

      return { success: true, messageId, unipileMessageId: result.message_id };
    } catch (error: any) {
      console.error(`[Message Worker] Job ${job.id} failed:`, error);

      // Update message with error
      await prisma.message.update({
        where: { id: messageId },
        data: {
          status: 'FAILED' as MessageStatus,
          errorMessage: error.message,
        },
      });

      throw error;
    }
  },
  {
    connection: redisConnection,
    concurrency: 2, // Process 2 messages at a time
    limiter: {
      max: 30, // Max 30 messages
      duration: 3600000, // Per hour
    },
  }
);

// Log usage
async function logMessageUsage(tenantId: string) {
  const currentMonth = new Date().toISOString().slice(0, 7);

  await prisma.usageLog.upsert({
    where: {
      tenantId_resourceType_month: {
        tenantId,
        resourceType: 'MESSAGE',
        month: currentMonth,
      },
    },
    update: {
      count: { increment: 1 },
    },
    create: {
      tenantId,
      resourceType: 'MESSAGE',
      month: currentMonth,
      count: 1,
    },
  });
}

// Worker event handlers
messageWorker.on('completed', (job) => {
  console.log(`[Message Worker] Job ${job.id} completed`);
});

messageWorker.on('failed', (job, err) => {
  console.error(`[Message Worker] Job ${job?.id} failed:`, err.message);
});

messageWorker.on('error', (err: any) => {
  // Only log Redis connection errors once
  const isRedisError = err.code === 'ECONNREFUSED' || 
                       err.message?.includes('ECONNREFUSED') ||
                       err.message?.includes('Redis') ||
                       err.name === 'AggregateError';
  if (isRedisError) {
    if (!messageWorkerErrorLogged) {
      console.error('[Message Worker] Redis connection error - will retry silently');
      messageWorkerErrorLogged = true;
    }
    // Silently ignore subsequent Redis errors
  } else {
    console.error('[Message Worker] Worker error:', err);
  }
});

// Reset error flag when worker is ready
messageWorker.on('ready', () => {
  messageWorkerErrorLogged = false;
  onRedisConnected();
});

console.log('✅ Message Worker started');

export default messageWorker;
