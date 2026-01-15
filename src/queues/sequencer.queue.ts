import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

/**
 * Sequencer Queue
 * Handles message sequencing and follow-ups (Message 1 → 2 → 3)
 */

// Track if Redis error has been logged to avoid spam
let sequencerQueueErrorLogged = false;

export const sequencerQueue = new Queue('sequencer', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 2,
    backoff: {
      type: 'fixed',
      delay: 10000,
    },
    removeOnComplete: {
      count: 200,
      age: 30 * 24 * 3600,
    },
    removeOnFail: {
      count: 100,
      age: 60 * 24 * 3600,
    },
  },
});

// Handle queue errors silently for Redis connection issues
sequencerQueue.on('error', (err: any) => {
  const isRedisError = err.code === 'ECONNREFUSED' || 
                       err.code === 'ETIMEDOUT' ||
                       err.errorno === 'ETIMEDOUT' ||
                       err.message?.includes('ECONNREFUSED') ||
                       err.message?.includes('ETIMEDOUT') ||
                       err.message?.includes('timeout') ||
                       err.message?.includes('connect ETIMEDOUT') ||
                       err.name === 'AggregateError';
  if (isRedisError) {
    if (!sequencerQueueErrorLogged) {
      console.error('[Sequencer Queue] Redis connection/timeout error - will retry automatically');
      sequencerQueueErrorLogged = true;
    }
  } else {
    console.error('[Sequencer Queue] Error:', err);
  }
});

export default sequencerQueue;
