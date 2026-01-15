import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

/**
 * Message Queue
 * Handles message sending with scheduling
 */

// Track if Redis error has been logged to avoid spam
let messageQueueErrorLogged = false;

export const messageQueue = new Queue('message', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 5000,
    },
    removeOnComplete: {
      count: 500,
      age: 30 * 24 * 3600,
    },
    removeOnFail: {
      count: 200,
      age: 60 * 24 * 3600,
    },
  },
});

// Handle queue errors silently for Redis connection issues
messageQueue.on('error', (err: any) => {
  const isRedisError = err.code === 'ECONNREFUSED' || 
                       err.code === 'ETIMEDOUT' ||
                       err.errorno === 'ETIMEDOUT' ||
                       err.message?.includes('ECONNREFUSED') ||
                       err.message?.includes('ETIMEDOUT') ||
                       err.message?.includes('timeout') ||
                       err.message?.includes('connect ETIMEDOUT') ||
                       err.name === 'AggregateError';
  if (isRedisError) {
    if (!messageQueueErrorLogged) {
      console.error('[Message Queue] Redis connection/timeout error - will retry automatically');
      messageQueueErrorLogged = true;
    }
  } else {
    console.error('[Message Queue] Error:', err);
  }
});

export default messageQueue;
