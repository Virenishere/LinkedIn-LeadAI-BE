import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

/**
 * Scraper Queue
 * Handles LinkedIn Sales Navigator scraping jobs
 */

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

// Log queue events (commented out due to TypeScript issues with BullMQ event types)
// These will work at runtime but TypeScript types are not fully compatible
// scraperQueue.on('waiting', (job: any) => {
//   console.log(`[Scraper Queue] Job ${job.id} is waiting`);
// });

// scraperQueue.on('active', (job: any) => {
//   console.log(`[Scraper Queue] Job ${job.id} is active`);
// });

// scraperQueue.on('completed', (job: any) => {
//   console.log(`[Scraper Queue] Job ${job.id} completed`);
// });

// scraperQueue.on('failed', (job: any, err: any) => {
//   console.error(`[Scraper Queue] Job ${job?.id} failed:`, err);
// });

export default scraperQueue;
