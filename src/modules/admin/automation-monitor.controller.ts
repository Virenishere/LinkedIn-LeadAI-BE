import { Request, Response } from 'express';
import { automationMonitorService } from './automation-monitor.service.js';

class AutomationMonitorController {
  /**
   * GET /api/v1/admin/automation/overview
   * Get comprehensive automation status for all 12 steps
   */
  async getOverview(req: Request, res: Response) {
    try {
      const overview = await automationMonitorService.getAutomationOverview();
      
      return res.json({
        success: true,
        data: overview,
      });
    } catch (error: any) {
      console.error('[AutomationMonitor] Error getting overview:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to get automation overview',
      });
    }
  }

  /**
   * GET /api/v1/admin/automation/step/:stepNumber
   * Get detailed status for a specific step
   */
  async getStepDetails(req: Request, res: Response) {
    try {
      const stepNumber = parseInt(req.params.stepNumber);
      
      if (isNaN(stepNumber) || stepNumber < 1 || stepNumber > 12) {
        return res.status(400).json({
          success: false,
          message: 'Invalid step number. Must be between 1 and 12.',
        });
      }

      const details = await automationMonitorService.getStepDetails(stepNumber);
      
      return res.json({
        success: true,
        data: details,
      });
    } catch (error: any) {
      console.error('[AutomationMonitor] Error getting step details:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to get step details',
      });
    }
  }

  /**
   * GET /api/v1/admin/automation/funnel
   * Get funnel analytics
   */
  async getFunnelAnalytics(req: Request, res: Response) {
    try {
      const funnel = await automationMonitorService.getFunnelAnalytics();
      
      return res.json({
        success: true,
        data: funnel,
      });
    } catch (error: any) {
      console.error('[AutomationMonitor] Error getting funnel analytics:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to get funnel analytics',
      });
    }
  }

  /**
   * POST /api/v1/admin/automation/trigger/:jobName
   * Manually trigger a cron job
   */
  async triggerCronJob(req: Request, res: Response) {
    try {
      const { jobName } = req.params;
      
      const validJobs = [
        'connection-sync',
        'profile-analysis',
        'message-generation',
        'message-sending',
        'connection-automation',
        'inmail-generation',
      ];

      if (!validJobs.includes(jobName)) {
        return res.status(400).json({
          success: false,
          message: `Invalid job name. Valid options: ${validJobs.join(', ')}`,
        });
      }

      const result = await automationMonitorService.triggerCronJob(jobName);
      
      if (result.success) {
        return res.json({
          success: true,
          message: `Job '${jobName}' triggered successfully`,
          data: result.result,
        });
      } else {
        return res.status(500).json({
          success: false,
          message: result.error || 'Failed to trigger job',
        });
      }
    } catch (error: any) {
      console.error('[AutomationMonitor] Error triggering cron job:', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Failed to trigger cron job',
      });
    }
  }
}

export const automationMonitorController = new AutomationMonitorController();

