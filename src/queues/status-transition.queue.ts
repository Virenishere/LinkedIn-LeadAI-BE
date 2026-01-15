import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

export interface StatusTransitionJobData {
  prospectId: string;
  tenantId: string;
  event: 'MESSAGE_SCHEDULED' | 'MESSAGE_SENT' | 'MESSAGE_FAILED' | 'AUTOMATION_PAUSED' | 'AUTOMATION_RESUMED' | 'STATUS_CHANGED' | 'REVIEW_FLAGGED' | 'REPLIED' | 'DISQUALIFIED';
  fromStatus?: string;
  toStatus?: string;
  fromStage?: string;
  toStage?: string;
  nextFollowUpAt?: string;
  triggeredBy: string;
  metadata?: Record<string, any>;
}

// Track if Redis error has been logged to avoid spam
let statusTransitionQueueErrorLogged = false;

export const statusTransitionQueue = new Queue('status-transition', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 5,
    backoff: {
      type: 'exponential',
      delay: 3000,
    },
    removeOnComplete: {
      count: 2000,
      age: 14 * 24 * 3600,
    },
    removeOnFail: {
      count: 500,
      age: 30 * 24 * 3600,
    },
  },
});

// Handle queue errors silently for Redis connection issues
statusTransitionQueue.on('error', (err: any) => {
  const isRedisError = err.code === 'ECONNREFUSED' || 
                       err.code === 'ETIMEDOUT' ||
                       err.errorno === 'ETIMEDOUT' ||
                       err.message?.includes('ECONNREFUSED') ||
                       err.message?.includes('ETIMEDOUT') ||
                       err.message?.includes('timeout') ||
                       err.message?.includes('connect ETIMEDOUT') ||
                       err.name === 'AggregateError';
  if (isRedisError) {
    if (!statusTransitionQueueErrorLogged) {
      console.error('[Status Transition Queue] Redis connection/timeout error - will retry automatically');
      statusTransitionQueueErrorLogged = true;
    }
  } else {
    console.error('[Status Transition Queue] Error:', err);
  }
});

export async function enqueueStatusTransition(data: StatusTransitionJobData) {
  const jobId = `lead-transition-${data.prospectId}-${Date.now()}`;
  
  await statusTransitionQueue.add('transition-status', data, {
    jobId,
    priority: 8,
  });
  
  console.log(`[Status Transition] Enqueued job: ${jobId}`);
  return jobId;
}
