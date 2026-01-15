import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

/**
 * Scraper Queue
 * Handles LinkedIn Sales Navigator scraping jobs
 */

// Track if Redis error has been logged to avoid spam
let scraperQueueErrorLogged = false;

export const scraperQueue = new Queue('scraper', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 5000,
    },
    removeOnComplete: {
      count: 100, // Keep last 100 completed jobs
      age: 7 * 24 * 3600, // Keep for 7 days
    },
    removeOnFail: {
      count: 50, // Keep last 50 failed jobs
      age: 30 * 24 * 3600, // Keep for 30 days
    },
  },
});

// Handle queue errors silently for Redis connection issues
scraperQueue.on('error', (err: any) => {
  const isRedisError = err.code === 'ECONNREFUSED' || 
                       err.code === 'ETIMEDOUT' ||
                       err.errorno === 'ETIMEDOUT' ||
                       err.message?.includes('ECONNREFUSED') ||
                       err.message?.includes('ETIMEDOUT') ||
                       err.message?.includes('timeout') ||
                       err.message?.includes('connect ETIMEDOUT') ||
                       err.name === 'AggregateError';
  if (isRedisError) {
    if (!scraperQueueErrorLogged) {
      console.error('[Scraper Queue] Redis connection/timeout error - will retry automatically');
      scraperQueueErrorLogged = true;
    }
  } else {
    console.error('[Scraper Queue] Error:', err);
  }
});

export default scraperQueue;
