import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

/**
 * Connection Queue
 * Handles LinkedIn connection request jobs with rate limiting
 */

// Track if Redis error has been logged to avoid spam
let connectionQueueErrorLogged = false;

export const connectionQueue = new Queue('connection', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 5000,
    },
    removeOnComplete: {
      count: 200,
      age: 7 * 24 * 3600,
    },
    removeOnFail: {
      count: 100,
      age: 30 * 24 * 3600,
    },
  },
});

// Handle queue errors silently for Redis connection issues
connectionQueue.on('error', (err: any) => {
  const isRedisError = err.code === 'ECONNREFUSED' || 
                       err.code === 'ETIMEDOUT' ||
                       err.errorno === 'ETIMEDOUT' ||
                       err.message?.includes('ECONNREFUSED') ||
                       err.message?.includes('ETIMEDOUT') ||
                       err.message?.includes('timeout') ||
                       err.message?.includes('connect ETIMEDOUT') ||
                       err.name === 'AggregateError';
  if (isRedisError) {
    if (!connectionQueueErrorLogged) {
      console.error('[Connection Queue] Redis connection/timeout error - will retry automatically');
      connectionQueueErrorLogged = true;
    }
  } else {
    console.error('[Connection Queue] Error:', err);
  }
});

export default connectionQueue;
