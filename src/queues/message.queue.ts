import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

/**
 * Message Queue
 * Handles message sending with scheduling
 */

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

// Log queue events (commented out due to TypeScript issues with BullMQ event types)

export default messageQueue;
