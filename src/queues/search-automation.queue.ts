import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

/**
 * Search Automation Queue
 * Handles automated LinkedIn search jobs
 */

// Track if Redis error has been logged to avoid spam
let searchAutomationQueueErrorLogged = false;

export const searchAutomationQueue = new Queue('search-automation', {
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
searchAutomationQueue.on('error', (err: any) => {
  const isRedisError = err.code === 'ECONNREFUSED' || 
                       err.message?.includes('ECONNREFUSED') ||
                       err.name === 'AggregateError';
  if (isRedisError) {
    if (!searchAutomationQueueErrorLogged) {
      console.error('[Search Automation Queue] Redis not available - queue operations will fail until Redis is connected');
      searchAutomationQueueErrorLogged = true;
    }
  } else {
    console.error('[Search Automation Queue] Error:', err);
  }
});

export default searchAutomationQueue;
