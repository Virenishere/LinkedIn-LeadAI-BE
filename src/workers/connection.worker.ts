import { Worker, Job } from 'bullmq';
import { redisConnection } from '../config/redis.js';
import { connectionService } from '../modules/connections/connection.service.js';

/**
 * Connection Worker
 * Processes LinkedIn connection request jobs
 */

interface ConnectionJob {
  tenantId: string;
  linkedInAccountId: string;
  prospectId: string;
  message?: string;
}

const connectionWorker = new Worker<ConnectionJob>(
  'connection',
  async (job: Job<ConnectionJob>) => {
    console.log(`[Connection Worker] Processing job ${job.id}`);

    const { tenantId, linkedInAccountId, prospectId, message } = job.data;

    try {
      // Execute connection request
      const result = await connectionService.executeConnectionRequest(
        tenantId,
        linkedInAccountId,
        prospectId,
        message
      );

      console.log(`[Connection Worker] Job ${job.id} completed: Connection sent to prospect`);

      return result;
    } catch (error: any) {
      console.error(`[Connection Worker] Job ${job.id} failed:`, error);
      throw error;
    }
  },
  {
    connection: redisConnection,
    concurrency: 1, // Process 1 at a time to respect rate limits
    limiter: {
      max: 15, // Max 15 connections
      duration: 3600000, // Per hour (3600000 ms)
    },
  }
);

// Worker event handlers
connectionWorker.on('completed', (job) => {
  console.log(`[Connection Worker] Job ${job.id} completed`);
});

connectionWorker.on('failed', (job, err) => {
  console.error(`[Connection Worker] Job ${job?.id} failed:`, err.message);
});

connectionWorker.on('error', (err) => {
  console.error('[Connection Worker] Worker error:', err);
});

console.log('✅ Connection Worker started');

export default connectionWorker;
