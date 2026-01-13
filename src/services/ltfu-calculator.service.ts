export type LeadStatus = 'HOT_LEAD' | 'QUALIFIED' | 'LTFU' | 'REVIEW' | 'UNQUALIFIED' | 'DISQUALIFIED';

export interface LTFUCalculation {
  nextFollowUpAt: Date;
  delayMs: number;
  canAutoSend: boolean;
  reason: string;
}

export class LTFUCalculatorService {
  /**
   * Calculate next LTFU date based on lead status
   * 
   * Rules:
   * - HOT_LEAD: 1 day
   * - QUALIFIED: 2 days
   * - LTFU: 35 days
   * - REVIEW: No auto-send (manual review required)
   * - UNQUALIFIED: No auto-send (needs qualification)
   * - DISQUALIFIED: No auto-send (DQ'd)
   */
  static calculateLTFU(leadStatus: LeadStatus): LTFUCalculation {
    const now = new Date();
    
    switch (leadStatus) {
      case 'HOT_LEAD':
        const hotLeadDate = new Date(now.getTime() + 1 * 24 * 60 * 60 * 1000);
        return {
          nextFollowUpAt: hotLeadDate,
          delayMs: 1 * 24 * 60 * 60 * 1000,
          canAutoSend: true,
          reason: 'Hot Lead - 1 day interval',
        };
        
      case 'QUALIFIED':
        const qualifiedDate = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
        return {
          nextFollowUpAt: qualifiedDate,
          delayMs: 2 * 24 * 60 * 60 * 1000,
          canAutoSend: true,
          reason: 'Qualified - 2 day interval',
        };
        
      case 'LTFU':
        const ltfuDate = new Date(now.getTime() + 35 * 24 * 60 * 60 * 1000);
        return {
          nextFollowUpAt: ltfuDate,
          delayMs: 35 * 24 * 60 * 60 * 1000,
          canAutoSend: true,
          reason: 'Long-Term Follow-Up - 35 day interval',
        };
        
      case 'REVIEW':
        return {
          nextFollowUpAt: now,
          delayMs: 0,
          canAutoSend: false,
          reason: 'Manual Review Required - no auto-send',
        };
        
      case 'UNQUALIFIED':
        return {
          nextFollowUpAt: now,
          delayMs: 0,
          canAutoSend: false,
          reason: 'Unqualified - needs manual status assignment',
        };
        
      case 'DISQUALIFIED':
        return {
          nextFollowUpAt: now,
          delayMs: 0,
          canAutoSend: false,
          reason: 'Disqualified - automation stopped',
        };
        
      default:
        return {
          nextFollowUpAt: now,
          delayMs: 0,
          canAutoSend: false,
          reason: `Unknown lead status: ${leadStatus}`,
        };
    }
  }
  
  /**
   * Determine if prospect should transition to LTFU after Message 3
   */
  static shouldTransitionToLTFU(prospect: {
    sentThirdMessage: boolean;
    leadStatus: string;
    hasReplied: boolean;
  }): boolean {
    if (!prospect.sentThirdMessage) {
      return false;
    }
    
    if (prospect.hasReplied) {
      return false; // Stop automation if replied
    }
    
    const autoSendStatuses = ['HOT_LEAD', 'QUALIFIED', 'LTFU'];
    return autoSendStatuses.includes(prospect.leadStatus);
  }
  
  /**
   * Get recommended action for user (for UI)
   */
  static getRecommendedAction(leadStatus: LeadStatus): string {
    switch (leadStatus) {
      case 'HOT_LEAD':
        return 'System will automatically follow up in 1 day';
      case 'QUALIFIED':
        return 'System will automatically follow up in 2 days';
      case 'LTFU':
        return 'System will automatically follow up in 35 days';
      case 'REVIEW':
        return 'Please review this lead and assign a status to continue automation';
      case 'UNQUALIFIED':
        return 'Please qualify this lead to enable automated follow-ups';
      case 'DISQUALIFIED':
        return 'Automation stopped - lead is disqualified';
      default:
        return 'Unknown status';
    }
  }
}
