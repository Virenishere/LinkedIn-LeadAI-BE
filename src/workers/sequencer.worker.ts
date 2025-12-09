import { Worker, Job } from 'bullmq';
import { redisConnection } from '../config/redis.js';
import { sequencerService } from '../modules/sequencer/sequencer.service.js';

/**
 * Sequencer Worker
 * Processes message sequencing jobs and checks for replies
 */

interface SequencerJob {
  prospectId: string;
  tenantId: string;
  action: 'start' | 'check' | 'pause' | 'resume';
}

const sequencerWorker = new Worker<SequencerJob>(
  'sequencer',
  async (job: Job<SequencerJob>) => {
    console.log(`[Sequencer Worker] Processing job ${job.id}`);

    const { prospectId, tenantId, action } = job.data;

    try {
      let result;

      switch (action) {
        case 'start':
          result = await sequencerService.startSequence(prospectId, tenantId);
          break;

        case 'check':
          result = await sequencerService.checkAndProgressSequence(prospectId);
          break;

        case 'pause':
          result = await sequencerService.pauseSequence(prospectId, tenantId);
          break;

        case 'resume':
          result = await sequencerService.resumeSequence(prospectId, tenantId);
          break;

        default:
          throw new Error(`Unknown action: ${action}`);
      }

      console.log(`[Sequencer Worker] Job ${job.id} completed`);

      return result;
    } catch (error: any) {
      console.error(`[Sequencer Worker] Job ${job.id} failed:`, error);
      throw error;
    }
  },
  {
    connection: redisConnection,
    concurrency: 5, // Process 5 at a time
  }
);

// Worker event handlers
sequencerWorker.on('completed', (job) => {
  console.log(`[Sequencer Worker] Job ${job.id} completed`);
});

sequencerWorker.on('failed', (job, err) => {
  console.error(`[Sequencer Worker] Job ${job?.id} failed:`, err.message);
});

sequencerWorker.on('error', (err) => {
  console.error('[Sequencer Worker] Worker error:', err);
});

console.log('✅ Sequencer Worker started');

export default sequencerWorker;
