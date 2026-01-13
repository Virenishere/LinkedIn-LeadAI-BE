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
