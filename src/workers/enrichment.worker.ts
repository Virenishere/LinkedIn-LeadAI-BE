import { Worker, Job } from 'bullmq';
import { redisConnection, onRedisConnected } from '../config/redis.js';
import { aiService } from '../modules/ai/ai.service.js';

/**
 * Enrichment Worker
 * Processes AI-powered prospect enrichment jobs
 */

// Track if Redis error has been logged to avoid spam
let enrichmentWorkerErrorLogged = false;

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

enrichmentWorker.on('error', (err: any) => {
  // Only log Redis connection errors once
  const isRedisError = err.code === 'ECONNREFUSED' || 
                       err.message?.includes('ECONNREFUSED') ||
                       err.message?.includes('Redis') ||
                       err.name === 'AggregateError';
  if (isRedisError) {
    if (!enrichmentWorkerErrorLogged) {
      console.error('[Enrichment Worker] Redis connection error - will retry silently');
      enrichmentWorkerErrorLogged = true;
    }
    // Silently ignore subsequent Redis errors
  } else {
    console.error('[Enrichment Worker] Worker error:', err);
  }
});

// Reset error flag when worker is ready
enrichmentWorker.on('ready', () => {
  enrichmentWorkerErrorLogged = false;
  onRedisConnected();
});

console.log('✅ Enrichment Worker started');

export default enrichmentWorker;
