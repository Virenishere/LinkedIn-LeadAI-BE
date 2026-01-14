/**
 * Follow-up Date Calculator Service
 * Calculates next follow-up dates based on prospect status
 * 
 * Step 1 Requirements:
 * - Qualification → Follow up in 2 days
 * - LTFU (Long-term follow-up) → Follow up in 35 days
 * - Hot lead → Follow up in 1 day
 * - Unsure/Review → No automatic follow-up (manual review needed)
 */

import type { ProspectStatus } from '../../types/prisma.js';

interface FollowUpConfig {
  days: number | null; // null means no automatic follow-up
  description: string;
}

// Follow-up configuration by status
// Step 8 Timing: Message 1→2: 2 days (first follow-up), Message 2→3: 7 days (second follow-up, 1 week), After Message 3: 7 days (LTFU)
const FOLLOWUP_CONFIG: Record<string, FollowUpConfig> = {
  QUALIFICATION: { days: 2, description: 'Qualification stage - follow up in 2 days' },
  LTFU: { days: 35, description: 'Long-term follow-up - follow up in 35 days' },
  HOT_LEAD: { days: 1, description: 'Hot lead - follow up in 1 day' },
  REVIEW: { days: null, description: 'Needs manual review - no automatic follow-up' },
  DQ: { days: null, description: 'Disqualified - no follow-up' },
  REPLIED: { days: 1, description: 'Replied - quick follow-up in 1 day' },
  MESSAGE_1_SENT: { days: 2, description: 'Message 1 sent - follow up in 2 days' },
  MESSAGE_2_SENT: { days: 7, description: 'Message 2 sent - follow up in 7 days (1 week)' },
  MESSAGE_3_SENT: { days: 7, description: 'Message 3 sent - follow up in 7 days / LTFU (Step 8)' },
  ACCEPTED_REQUEST: { days: 1, description: 'Connection accepted - send first message in 1 day' },
  CONNECTED: { days: 1, description: 'Connected - send first message in 1 day' },
  CONNECTION_PENDING: { days: 7, description: 'Connection pending - check back in 7 days' },
  NOT_INTERESTED: { days: null, description: 'Not interested - no follow-up' },
  BOUNCED: { days: null, description: 'Bounced - no follow-up' },
  SCRAPED: { days: null, description: 'Scraped - needs processing first' },
  ENRICHED: { days: null, description: 'Enriched - needs connection request' },
};

class FollowUpCalculatorService {
  /**
   * Calculate the next follow-up date based on prospect status
   * @param status - Current prospect status
   * @param fromDate - Date to calculate from (defaults to now)
   * @returns Date or null if no follow-up needed
   */
  calculateNextFollowUpDate(status: ProspectStatus | string, fromDate: Date = new Date()): Date | null {
    const config = FOLLOWUP_CONFIG[status];
    
    if (!config || config.days === null) {
      return null;
    }

    const followUpDate = new Date(fromDate);
    followUpDate.setDate(followUpDate.getDate() + config.days);
    followUpDate.setHours(9, 0, 0, 0); // Set to 9 AM for business hours
    
    return followUpDate;
  }

  /**
   * Get follow-up configuration for a status
   */
  getFollowUpConfig(status: ProspectStatus | string): FollowUpConfig | null {
    return FOLLOWUP_CONFIG[status] || null;
  }

  /**
   * Check if a status requires manual review
   */
  needsManualReview(status: ProspectStatus | string): boolean {
    return status === 'REVIEW' || !FOLLOWUP_CONFIG[status] || FOLLOWUP_CONFIG[status].days === null;
  }

  /**
   * Determine the appropriate status based on message analysis
   * This can be extended with AI/NLP analysis
   */
  analyzeMessageForStatus(messageText: string, currentStatus: ProspectStatus | string): ProspectStatus | string {
    const lowerMessage = messageText.toLowerCase();

    // Check for disqualification signals
    const dqSignals = [
      'not interested',
      'no thanks',
      'unsubscribe',
      'stop messaging',
      'remove me',
      'don\'t contact',
      'not looking',
      'not a good fit',
    ];

    if (dqSignals.some(signal => lowerMessage.includes(signal))) {
      return 'DQ';
    }

    // Check for hot lead signals (meeting/call interest)
    const hotLeadSignals = [
      'let\'s schedule',
      'book a call',
      'set up a meeting',
      'interested in learning more',
      'sounds interesting',
      'tell me more',
      'let\'s talk',
      'available for a call',
      'calendar',
      'meet.google.com',
      'zoom.us',
      'calendly',
    ];

    if (hotLeadSignals.some(signal => lowerMessage.includes(signal))) {
      return 'HOT_LEAD';
    }

    // Check for qualification signals (engagement but not ready)
    const qualificationSignals = [
      'maybe',
      'possibly',
      'not sure',
      'need to think',
      'get back to you',
      'check with',
      'discuss with',
    ];

    if (qualificationSignals.some(signal => lowerMessage.includes(signal))) {
      return 'QUALIFICATION';
    }

    // Check for long-term signals
    const ltfuSignals = [
      'not right now',
      'busy right now',
      'maybe later',
      'next quarter',
      'next year',
      'in a few months',
    ];

    if (ltfuSignals.some(signal => lowerMessage.includes(signal))) {
      return 'LTFU';
    }

    // If we can't determine, mark for review
    if (messageText.length > 0 && currentStatus === 'REPLIED') {
      return 'REVIEW';
    }

    return currentStatus;
  }

  /**
   * Get all follow-up configurations
   */
  getAllConfigs(): Record<string, FollowUpConfig> {
    return { ...FOLLOWUP_CONFIG };
  }
}

export const followUpCalculatorService = new FollowUpCalculatorService();

