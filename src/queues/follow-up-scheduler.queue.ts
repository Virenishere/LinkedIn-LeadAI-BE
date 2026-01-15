import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

export interface ScheduleFollowUpJobData {
  prospectId: string;
  tenantId: string;
  currentStage: 'NO_MESSAGE_SENT' | 'MESSAGE_1_SENT' | 'MESSAGE_2_SENT' | 'MESSAGE_3_SENT' | 'LTFU_ACTIVE';
  leadStatus: 'HOT_LEAD' | 'QUALIFIED' | 'LTFU' | 'REVIEW' | 'UNQUALIFIED' | 'DISQUALIFIED';
  triggeredBy: 'CRON' | 'MANUAL' | 'MESSAGE_SENT' | string;
}

// Track if Redis error has been logged to avoid spam
let followUpSchedulerQueueErrorLogged = false;

export const followUpSchedulerQueue = new Queue('follow-up-scheduler', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 5000,
    },
    removeOnComplete: {
      count: 1000,
      age: 7 * 24 * 3600,
    },
    removeOnFail: {
      count: 500,
      age: 14 * 24 * 3600,
    },
  },
});

// Handle queue errors silently for Redis connection issues
followUpSchedulerQueue.on('error', (err: any) => {
  const isRedisError = err.code === 'ECONNREFUSED' || 
                       err.code === 'ETIMEDOUT' ||
                       err.errorno === 'ETIMEDOUT' ||
                       err.message?.includes('ECONNREFUSED') ||
                       err.message?.includes('ETIMEDOUT') ||
                       err.message?.includes('timeout') ||
                       err.message?.includes('connect ETIMEDOUT') ||
                       err.name === 'AggregateError';
  if (isRedisError) {
    if (!followUpSchedulerQueueErrorLogged) {
      console.error('[Follow-Up Scheduler Queue] Redis connection/timeout error - will retry automatically');
      followUpSchedulerQueueErrorLogged = true;
    }
  } else {
    console.error('[Follow-Up Scheduler Queue] Error:', err);
  }
});

export async function enqueueFollowUpSchedule(data: ScheduleFollowUpJobData) {
  const jobId = `lead-schedule-${data.prospectId}-${Date.now()}`;
  
  await followUpSchedulerQueue.add('schedule-follow-up', data, {
    jobId,
    priority: 10,
  });
  
  console.log(`[Follow-Up Scheduler] Enqueued job: ${jobId}`);
  return jobId;
}
