import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

/**
 * Enrichment Queue
 * Handles AI-powered prospect enrichment jobs
 */

// Track if Redis error has been logged to avoid spam
let enrichmentQueueErrorLogged = false;

export const enrichmentQueue = new Queue('enrichment', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 2,
    backoff: {
      type: 'exponential',
      delay: 3000,
    },
    removeOnComplete: {
      count: 100,
      age: 7 * 24 * 3600,
    },
    removeOnFail: {
      count: 50,
      age: 30 * 24 * 3600,
    },
  },
});

// Handle queue errors silently for Redis connection issues
enrichmentQueue.on('error', (err: any) => {
  const isRedisError = err.code === 'ECONNREFUSED' || 
                       err.code === 'ETIMEDOUT' ||
                       err.errorno === 'ETIMEDOUT' ||
                       err.message?.includes('ECONNREFUSED') ||
                       err.message?.includes('ETIMEDOUT') ||
                       err.message?.includes('timeout') ||
                       err.message?.includes('connect ETIMEDOUT') ||
                       err.name === 'AggregateError';
  if (isRedisError) {
    if (!enrichmentQueueErrorLogged) {
      console.error('[Enrichment Queue] Redis connection/timeout error - will retry automatically');
      enrichmentQueueErrorLogged = true;
    }
  } else {
    console.error('[Enrichment Queue] Error:', err);
  }
});

export default enrichmentQueue;
