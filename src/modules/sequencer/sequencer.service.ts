import { prisma } from '../../db/prisma/client.js';
import { aiService } from '../ai/ai.service.js';
import { messageQueue } from '../../queues/message.queue.js';
import { sequencerQueue } from '../../queues/sequencer.queue.js';
import type { MessageStatus, ProspectStatus } from '../../types/prisma.js';

/**
 * Message Sequencer Service
 * Handles automated message sequencing (Message 1 → 2 → 3)
 */

interface SequenceOptions {
  campaignId?: string;
  useAI?: boolean;
  tone?: 'CASUAL' | 'PROFESSIONAL' | 'FRIENDLY';
}

class SequencerService {
  /**
   * Start message sequence for a connected prospect
   */
  async startSequence(prospectId: string, tenantId: string, options: SequenceOptions = {}) {
    // Verify prospect
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId,
        status: 'CONNECTED',
      },
      include: {
        campaign: true,
        linkedInAccount: true,
      },
    });

    if (!prospect) {
      throw new Error('Prospect not found or not connected');
    }

    // Get campaign settings or use defaults
    const campaign = prospect.campaign;
    const delays = {
      message1: campaign?.message1DelayDays || 0,
      message2: campaign?.message2DelayDays || 3,
      message3: campaign?.message3DelayDays || 7,
    };

    // Check if sequence already exists
    const existingMessages = await prisma.message.findMany({
      where: {
        prospectId,
      },
    });

    if (existingMessages.length > 0) {
      throw new Error('Message sequence already exists for this prospect');
    }

    // Generate or get message templates
    const templates = await this.getMessageTemplates(
      prospect,
      options.campaignId || prospect.campaignId,
      options.useAI !== false,
      options.tone
    );

    // Create all 3 messages with delays
    const now = new Date();
    const messages = [];

    for (let i = 0; i < 3; i++) {
      const sequence = i + 1;
      const delayDays = i === 0 ? delays.message1 : i === 1 ? delays.message2 : delays.message3;
      const scheduledFor = new Date(now.getTime() + delayDays * 24 * 60 * 60 * 1000);

      const message = await prisma.message.create({
        data: {
          prospectId,
          linkedInAccountId: prospect.linkedInAccountId,
          templateId: templates[i]?.id || null,
          body: templates[i]?.body || `Default message ${sequence}`,
          sequence,
          status: 'SCHEDULED' as MessageStatus,
          scheduledFor,
        },
      });

      // Queue the message for sending
      await messageQueue.add(
        'send-message',
        {
          messageId: message.id,
          tenantId,
        },
        {
          delay: delayDays * 24 * 60 * 60 * 1000,
        }
      );

      messages.push(message);
    }

    return {
      prospectId,
      messagesCreated: messages.length,
      messages: messages.map((m) => ({
        id: m.id,
        sequence: m.sequence,
        scheduledFor: m.scheduledFor,
        status: m.status,
      })),
    };
  }

  /**
   * Get or generate message templates for prospect
   */
  private async getMessageTemplates(
    prospect: any,
    campaignId?: string | null,
    useAI: boolean = true,
    tone?: string
  ) {
    // If campaign has templates, use them
    if (campaignId) {
      const templates = await prisma.messageTemplate.findMany({
        where: {
          campaignId,
        },
        orderBy: {
          sequence: 'asc',
        },
      });

      if (templates.length === 3) {
        return templates;
      }
    }

    // Generate with AI
    if (useAI) {
      const prospectData = {
        firstName: prospect.firstName,
        lastName: prospect.lastName,
        fullName: prospect.fullName,
        company: prospect.company,
        position: prospect.position,
      };

      const tenantId = prospect.tenantId;

      const messages = await Promise.all([
        aiService.generateMessage(
          {
            sequence: 1,
            prospectData,
            tone: (tone as any) || 'PROFESSIONAL',
          },
          tenantId
        ),
        aiService.generateMessage(
          {
            sequence: 2,
            prospectData,
            tone: (tone as any) || 'PROFESSIONAL',
          },
          tenantId
        ),
        aiService.generateMessage(
          {
            sequence: 3,
            prospectData,
            tone: (tone as any) || 'PROFESSIONAL',
          },
          tenantId
        ),
      ]);

      return messages.map((body, index) => ({
        id: undefined,
        body,
        sequence: index + 1,
      }));
    }

    // Default templates
    return [
      {
        id: undefined,
        body: `Hi ${prospect.firstName}, thanks for connecting! I noticed your work at ${prospect.company || 'your company'} and would love to learn more about what you do.`,
        sequence: 1,
      },
      {
        id: undefined,
        body: `Hi ${prospect.firstName}, following up on my previous message. I thought you might find [resource/insight] interesting given your role in ${prospect.position || 'your position'}.`,
        sequence: 2,
      },
      {
        id: undefined,
        body: `Hi ${prospect.firstName}, last quick note from me. If you're interested in [value proposition], let me know. Otherwise, no worries!`,
        sequence: 3,
      },
    ];
  }

  /**
   * Pause sequence for a prospect
   */
  async pauseSequence(prospectId: string, tenantId: string) {
    // Get all pending/scheduled messages
    const messages = await prisma.message.findMany({
      where: {
        prospectId,
        prospect: {
          tenantId,
        },
        status: {
          in: ['PENDING', 'SCHEDULED'],
        },
      },
    });

    // Update messages to CANCELLED
    await prisma.message.updateMany({
      where: {
        id: {
          in: messages.map((m) => m.id),
        },
      },
      data: {
        status: 'CANCELLED' as MessageStatus,
      },
    });

    // Try to remove from queue (best effort)
    for (const message of messages) {
      try {
        // This would require storing job IDs - for now, just mark as cancelled
        console.log(`Message ${message.id} marked as cancelled`);
      } catch (error) {
        console.error(`Failed to cancel job for message ${message.id}`);
      }
    }

    return {
      prospectId,
      cancelledMessages: messages.length,
    };
  }

  /**
   * Resume sequence for a prospect
   */
  async resumeSequence(prospectId: string, tenantId: string) {
    // Get cancelled messages
    const messages = await prisma.message.findMany({
      where: {
        prospectId,
        prospect: {
          tenantId,
        },
        status: 'CANCELLED',
      },
      orderBy: {
        sequence: 'asc',
      },
    });

    if (messages.length === 0) {
      throw new Error('No cancelled messages found for this prospect');
    }

    // Reschedule messages
    const now = new Date();
    const resumedMessages = [];

    for (const message of messages) {
      const delayDays = message.sequence === 1 ? 0 : message.sequence === 2 ? 3 : 7;
      const scheduledFor = new Date(now.getTime() + delayDays * 24 * 60 * 60 * 1000);

      const updated = await prisma.message.update({
        where: { id: message.id },
        data: {
          status: 'SCHEDULED' as MessageStatus,
          scheduledFor,
        },
      });

      // Re-queue
      await messageQueue.add(
        'send-message',
        {
          messageId: message.id,
          tenantId,
        },
        {
          delay: delayDays * 24 * 60 * 60 * 1000,
        }
      );

      resumedMessages.push(updated);
    }

    return {
      prospectId,
      resumedMessages: resumedMessages.length,
    };
  }

  /**
   * Get sequence status for a prospect
   */
  async getSequenceStatus(prospectId: string, tenantId: string) {
    const messages = await prisma.message.findMany({
      where: {
        prospectId,
        prospect: {
          tenantId,
        },
      },
      orderBy: {
        sequence: 'asc',
      },
    });

    return {
      prospectId,
      totalMessages: messages.length,
      messages: messages.map((m) => ({
        id: m.id,
        sequence: m.sequence,
        status: m.status,
        scheduledFor: m.scheduledFor,
        sentAt: m.sentAt,
      })),
    };
  }

  /**
   * Process sequence progression (called by worker)
   * Check if prospect replied, and stop sequence if they did
   */
  async checkAndProgressSequence(prospectId: string) {
    const prospect = await prisma.prospect.findUnique({
      where: { id: prospectId },
    });

    if (!prospect) {
      return;
    }

    // If prospect replied, cancel remaining messages
    if (prospect.status === 'REPLIED') {
      await this.pauseSequence(prospectId, prospect.tenantId);
    }
  }
}

export const sequencerService = new SequencerService();
