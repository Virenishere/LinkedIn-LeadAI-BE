import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

/**
 * Sequencer Queue
 * Handles message sequencing and follow-ups (Message 1 → 2 → 3)
 */

export const sequencerQueue = new Queue('sequencer', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 2,
    backoff: {
      type: 'fixed',
      delay: 10000,
    },
    removeOnComplete: {
      count: 200,
      age: 30 * 24 * 3600,
    },
    removeOnFail: {
      count: 100,
      age: 60 * 24 * 3600,
    },
  },
});

// Log queue events (commented out due to TypeScript issues with BullMQ event types)

export default sequencerQueue;
