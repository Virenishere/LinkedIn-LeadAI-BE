import { Worker, Job } from 'bullmq';
import { redisConnection } from '../config/redis.js';
import { aiService } from '../modules/ai/ai.service.js';

/**
 * Enrichment Worker
 * Processes AI-powered prospect enrichment jobs
 */

interface EnrichmentJob {
  prospectId: string;
  tenantId: string;
}

const enrichmentWorker = new Worker<EnrichmentJob>(
  'enrichment',
  async (job: Job<EnrichmentJob>) => {
    console.log(`[Enrichment Worker] Processing job ${job.id}`);

    const { prospectId, tenantId } = job.data;

    try {
      // Execute AI enrichment
      const analysis = await aiService.analyzeProfile(prospectId, tenantId);

      console.log(`[Enrichment Worker] Job ${job.id} completed: Prospect enriched`);

      return analysis;
    } catch (error: any) {
      console.error(`[Enrichment Worker] Job ${job.id} failed:`, error);
      throw error;
    }
  },
  {
    connection: redisConnection,
    concurrency: 3, // Process 3 at a time
    limiter: {
      max: 20, // Max 20 AI requests
      duration: 60000, // Per minute
    },
  }
);

// Worker event handlers
enrichmentWorker.on('completed', (job) => {
  console.log(`[Enrichment Worker] Job ${job.id} completed`);
});

enrichmentWorker.on('failed', (job, err) => {
  console.error(`[Enrichment Worker] Job ${job?.id} failed:`, err.message);
});

enrichmentWorker.on('error', (err) => {
  console.error('[Enrichment Worker] Worker error:', err);
});

console.log('✅ Enrichment Worker started');

export default enrichmentWorker;
