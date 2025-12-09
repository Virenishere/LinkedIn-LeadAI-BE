import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

/**
 * Connection Queue
 * Handles LinkedIn connection request jobs with rate limiting
 */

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

// Log queue events (commented out due to TypeScript issues with BullMQ event types)
// These will work at runtime but TypeScript types are not fully compatible

export default connectionQueue;
