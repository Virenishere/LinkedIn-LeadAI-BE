import { aiService } from '../ai/ai.service.js';
import type { ProfileAnalysis } from '../ai/ai.service.js';

/**
 * Enrichment Service
 * Wrapper around AI service for enrichment operations
 */

class EnrichmentService {
  /**
   * Enrich a single prospect
   */
  async enrichProspect(prospectId: string, tenantId: string): Promise<ProfileAnalysis> {
    return await aiService.analyzeProfile(prospectId, tenantId);
  }

  /**
   * Batch enrich multiple prospects
   */
  async batchEnrich(prospectIds: string[], tenantId: string): Promise<Array<{ prospectId: string; success: boolean; analysis?: ProfileAnalysis; error?: string }>> {
    return await aiService.batchAnalyzeProfiles(prospectIds, tenantId);
  }
}

export const enrichmentService = new EnrichmentService();
