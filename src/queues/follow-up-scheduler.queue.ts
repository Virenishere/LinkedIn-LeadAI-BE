import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

export interface ScheduleFollowUpJobData {
  prospectId: string;
  tenantId: string;
  currentStage: 'NO_MESSAGE_SENT' | 'MESSAGE_1_SENT' | 'MESSAGE_2_SENT' | 'MESSAGE_3_SENT' | 'LTFU_ACTIVE';
  leadStatus: 'HOT_LEAD' | 'QUALIFIED' | 'LTFU' | 'REVIEW' | 'UNQUALIFIED' | 'DISQUALIFIED';
  triggeredBy: 'CRON' | 'MANUAL' | 'MESSAGE_SENT' | string;
}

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

export async function enqueueFollowUpSchedule(data: ScheduleFollowUpJobData) {
  const jobId = `lead-schedule-${data.prospectId}-${Date.now()}`;
  
  await followUpSchedulerQueue.add('schedule-follow-up', data, {
    jobId,
    priority: 10,
  });
  
  console.log(`[Follow-Up Scheduler] Enqueued job: ${jobId}`);
  return jobId;
}
