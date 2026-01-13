import { prisma } from '../db/prisma/client.js';
import { enqueueFollowUpSchedule } from '../queues/follow-up-scheduler.queue.js';

/**
 * Automation Trigger Service
 * 
 * Functions to trigger automation for prospects that are ready
 */

/**
 * Trigger automation for a single prospect
 * Use this when a prospect has messages generated and is ready to start automation
 */
export async function triggerAutomationForProspect(prospectId: string, tenantId: string) {
  const prospect = await prisma.prospect.findUnique({
    where: { id: prospectId },
  });
  
  if (!prospect) {
    throw new Error(`Prospect not found: ${prospectId}`);
  }
  
  // Check if prospect is ready (has messages generated, not paused, not replied)
  if (!prospect.adjustedMessage1) {
    throw new Error('Prospect does not have messages generated yet');
  }
  
  if (prospect.pausedAutomation) {
    throw new Error('Automation is paused for this prospect');
  }
  
  if (prospect.hasReplied) {
    throw new Error('Prospect has already replied');
  }
  
  // Determine current stage
  let currentStage: 'NO_MESSAGE_SENT' | 'MESSAGE_1_SENT' | 'MESSAGE_2_SENT' | 'MESSAGE_3_SENT' | 'LTFU_ACTIVE' = 'NO_MESSAGE_SENT';
  
  if (prospect.sentThirdMessage) {
    currentStage = 'MESSAGE_3_SENT';
  } else if (prospect.sentSecondMessage) {
    currentStage = 'MESSAGE_2_SENT';
  } else if (prospect.sentFirstMessage) {
    currentStage = 'MESSAGE_1_SENT';
  }
  
  // Enqueue follow-up schedule
  const jobId = await enqueueFollowUpSchedule({
    prospectId,
    tenantId,
    currentStage,
    leadStatus: prospect.leadStatus as any,
    triggeredBy: 'MANUAL_TRIGGER',
  });
  
  console.log(`[Automation Trigger] Started automation for prospect ${prospectId}, job: ${jobId}`);
  
  return jobId;
}

/**
 * Trigger automation for all ready prospects in a tenant
 * Use this to start automation for prospects that have messages generated
 */
export async function triggerAutomationForReadyProspects(tenantId: string, limit: number = 50) {
  const prospects = await prisma.prospect.findMany({
    where: {
      tenantId,
      adjustedMessage1: { not: null }, // Has messages generated
      pausedAutomation: false,
      hasReplied: false,
      followUpStage: 'NO_MESSAGE_SENT', // Not started yet
      status: {
        in: ['READY_TO_SEND', 'ACCEPTED_REQUEST', 'CONNECTED'], // Ready states
      },
    },
    take: limit,
  });
  
  console.log(`[Automation Trigger] Found ${prospects.length} ready prospects for tenant ${tenantId}`);
  
  const results = [];
  
  for (const prospect of prospects) {
    try {
      const jobId = await enqueueFollowUpSchedule({
        prospectId: prospect.id,
        tenantId: prospect.tenantId,
        currentStage: 'NO_MESSAGE_SENT',
        leadStatus: prospect.leadStatus as any,
        triggeredBy: 'BATCH_TRIGGER',
      });
      
      results.push({ prospectId: prospect.id, success: true, jobId });
    } catch (error: any) {
      console.error(`[Automation Trigger] Failed for prospect ${prospect.id}:`, error.message);
      results.push({ prospectId: prospect.id, success: false, error: error.message });
    }
  }
  
  return results;
}

/**
 * Trigger automation for prospects after Message 3 (LTFU flow)
 * Use this when Message 3 is sent and we need to start LTFU
 */
export async function triggerLTFUForProspect(prospectId: string, tenantId: string, leadStatus: 'HOT_LEAD' | 'QUALIFIED' | 'LTFU') {
  const prospect = await prisma.prospect.findUnique({
    where: { id: prospectId },
  });
  
  if (!prospect) {
    throw new Error(`Prospect not found: ${prospectId}`);
  }
  
  if (!prospect.sentThirdMessage) {
    throw new Error('Prospect has not sent Message 3 yet');
  }
  
  // Update lead status
  await prisma.prospect.update({
    where: { id: prospectId },
    data: {
      leadStatus: leadStatus as any,
      leadStatusUpdatedAt: new Date(),
    },
  });
  
  // Enqueue LTFU follow-up
  const jobId = await enqueueFollowUpSchedule({
    prospectId,
    tenantId,
    currentStage: 'MESSAGE_3_SENT',
    leadStatus,
    triggeredBy: 'LTFU_TRIGGER',
  });
  
  console.log(`[Automation Trigger] Started LTFU for prospect ${prospectId} with status ${leadStatus}, job: ${jobId}`);
  
  return jobId;
}
