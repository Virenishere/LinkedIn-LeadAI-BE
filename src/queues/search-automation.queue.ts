import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

/**
 * Search Automation Queue
 * Handles automated LinkedIn search jobs
 */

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

export default searchAutomationQueue;
