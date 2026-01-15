import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

export interface SendMessageJobData {
  prospectId: string;
  tenantId: string;
  messageStage: 1 | 2 | 3 | 'LTFU';
  messageContent: string;
  profileUrl: string;
  scheduledFor: string; // ISO date
  triggeredBy: 'CRON' | 'MANUAL' | string;
}

// Track if Redis error has been logged to avoid spam
let messageSenderQueueErrorLogged = false;

export const messageSenderQueue = new Queue('message-sender', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 60000, // 1 minute
    },
    removeOnComplete: {
      count: 5000,
      age: 30 * 24 * 3600,
    },
    removeOnFail: {
      count: 1000,
      age: 60 * 24 * 3600,
    },
  },
});

// Handle queue errors silently for Redis connection issues
messageSenderQueue.on('error', (err: any) => {
  const isRedisError = err.code === 'ECONNREFUSED' || 
                       err.code === 'ETIMEDOUT' ||
                       err.errorno === 'ETIMEDOUT' ||
                       err.message?.includes('ECONNREFUSED') ||
                       err.message?.includes('ETIMEDOUT') ||
                       err.message?.includes('timeout') ||
                       err.message?.includes('connect ETIMEDOUT') ||
                       err.name === 'AggregateError';
  if (isRedisError) {
    if (!messageSenderQueueErrorLogged) {
      console.error('[Message Sender Queue] Redis connection/timeout error - will retry automatically');
      messageSenderQueueErrorLogged = true;
    }
  } else {
    console.error('[Message Sender Queue] Error:', err);
  }
});

export async function enqueueSendMessage(data: SendMessageJobData, delayMs: number = 0) {
  const stage = typeof data.messageStage === 'number' ? data.messageStage : 'LTFU';
  const jobId = `lead-send-${data.prospectId}-${stage}`;
  
  // Remove any existing job with same ID (idempotency)
  try {
    const existingJob = await messageSenderQueue.getJob(jobId);
    if (existingJob) {
      await existingJob.remove();
      console.log(`[Message Sender] Removed duplicate job: ${jobId}`);
    }
  } catch (err) {
    // Job doesn't exist, that's fine
  }
  
  await messageSenderQueue.add('send-message', data, {
    jobId,
    delay: delayMs,
    priority: 5,
  });
  
  console.log(`[Message Sender] Enqueued job: ${jobId} (delay: ${delayMs}ms)`);
  return jobId;
}
