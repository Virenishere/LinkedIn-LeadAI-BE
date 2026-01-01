import { Request, Response } from 'express';
import { searchAutomationService } from './search-automation.service.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';

class SearchAutomationController {
  /**
   * Activate Search Automation
   * POST /api/v1/unipile/linkedin/search/automation/activate
   */
  async activateAutomation(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const {
        searchConfig,
        automationSettings,
        name,
        description,
      } = req.body;

      if (!searchConfig) {
        return res.status(400).json({
          success: false,
          message: 'searchConfig is required',
        });
      }

      // Validate at least one search filter
      if (
        !searchConfig.keywords &&
        !searchConfig.location &&
        !searchConfig.industry &&
        !searchConfig.company_size
      ) {
        return res.status(400).json({
          success: false,
          message: 'At least one search filter is required (keywords, location, industry, or company_size)',
        });
      }

      console.log('[activateAutomation] Activating automation for tenant:', user.tenantId);

      const result = await searchAutomationService.activateAutomation({
        tenantId: user.tenantId,
        searchConfig,
        automationSettings: automationSettings || {},
        name,
        description,
      });

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error('❌ activateAutomation error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to activate search automation',
      });
    }
  }

  /**
   * Deactivate Search Automation
   * POST /api/v1/unipile/linkedin/search/automation/:automationId/deactivate
   */
  async deactivateAutomation(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { automationId } = req.params;

      if (!automationId) {
        return res.status(400).json({
          success: false,
          message: 'Automation ID is required',
        });
      }

      const result = await searchAutomationService.deactivateAutomation(
        automationId,
        user.tenantId
      );

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error('❌ deactivateAutomation error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to deactivate search automation',
      });
    }
  }

  /**
   * Get All Search Automations with Monitoring Stats
   * GET /api/v1/unipile/linkedin/search/automation
   */
  async getAutomations(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;

      if (!user || !user.tenantId) {
        console.log('[getAutomations] Unauthorized - no user or tenantId');
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      console.log('[getAutomations] Fetching automations for user:', user.id, 'tenant:', user.tenantId);

      const result = await searchAutomationService.getAutomations(user.tenantId);

      console.log('[getAutomations] Returning result:', {
        total: result.total,
        automationsCount: result.automations?.length || 0,
        hasTenantStats: !!result.tenantStats,
      });

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error('❌ getAutomations error:', error);
      console.error('❌ getAutomations error stack:', error.stack);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to get search automations',
        error: process.env.NODE_ENV === 'development' ? error.stack : undefined,
      });
    }
  }

  /**
   * Get Detailed Monitoring for a Specific Automation
   * GET /api/v1/unipile/linkedin/search/automation/:automationId/monitoring
   */
  async getAutomationMonitoring(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { automationId } = req.params;

      if (!automationId) {
        return res.status(400).json({
          success: false,
          message: 'Automation ID is required',
        });
      }

      const result = await searchAutomationService.getAutomationMonitoring(
        automationId,
        user.tenantId
      );

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error('❌ getAutomationMonitoring error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to get automation monitoring',
      });
    }
  }

  /**
   * Pause Search Automation
   * POST /api/v1/unipile/linkedin/search/automation/:automationId/pause
   */
  async pauseAutomation(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { automationId } = req.params;

      if (!automationId) {
        return res.status(400).json({
          success: false,
          message: 'Automation ID is required',
        });
      }

      const result = await searchAutomationService.pauseAutomation(
        automationId,
        user.tenantId
      );

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error('❌ pauseAutomation error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to pause search automation',
      });
    }
  }

  /**
   * Resume Search Automation
   * POST /api/v1/unipile/linkedin/search/automation/:automationId/resume
   */
  async resumeAutomation(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { automationId } = req.params;

      if (!automationId) {
        return res.status(400).json({
          success: false,
          message: 'Automation ID is required',
        });
      }

      const result = await searchAutomationService.resumeAutomation(
        automationId,
        user.tenantId
      );

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error('❌ resumeAutomation error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to resume search automation',
      });
    }
  }

  /**
   * Delete Search Automation
   * DELETE /api/v1/unipile/linkedin/search/automation/:automationId
   */
  async deleteAutomation(req: Request, res: Response) {
    try {
      const user = (req as AuthRequest).user;

      if (!user || !user.tenantId) {
        return res.status(401).json({
          success: false,
          message: 'Unauthorized',
        });
      }

      const { automationId } = req.params;

      if (!automationId) {
        return res.status(400).json({
          success: false,
          message: 'Automation ID is required',
        });
      }

      const result = await searchAutomationService.deleteAutomation(
        automationId,
        user.tenantId
      );

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error('❌ deleteAutomation error:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to delete search automation',
      });
    }
  }
}

export const searchAutomationController = new SearchAutomationController();
