import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

/**
 * Enrichment Queue
 * Handles AI-powered prospect enrichment jobs
 */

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

// Log queue events (commented out due to TypeScript issues with BullMQ event types)

export default enrichmentQueue;
