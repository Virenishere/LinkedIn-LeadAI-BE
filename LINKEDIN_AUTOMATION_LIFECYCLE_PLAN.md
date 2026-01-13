# LinkedIn Automation Lifecycle - Complete Implementation Plan

**Date:** January 13, 2026  
**Status:** Production-Ready Architecture  
**Backend Stack:** Node.js + TypeScript + Prisma + PostgreSQL + BullMQ + Redis + node-cron

---

## Table of Contents

1. [Executive Summary](#executive-summary)
2. [Current Architecture Analysis](#current-architecture-analysis)
3. [Prisma Schema Extensions](#prisma-schema-extensions)
4. [Queue Architecture & Job Design](#queue-architecture--job-design)
5. [Message Sending Flow](#message-sending-flow)
6. [LTFU (Long-Term Follow-Up) Logic](#ltfu-logic)
7. [Cron Jobs & Monitoring](#cron-jobs--monitoring)
8. [Frontend API Contracts](#frontend-api-contracts)
9. [User Dashboard UX](#user-dashboard-ux)
10. [Implementation Roadmap](#implementation-roadmap)
11. [Testing Strategy](#testing-strategy)
12. [Deployment Checklist](#deployment-checklist)

---

## 1. Executive Summary

### Goal
Build a **fault-tolerant, transparent, and extensible** LinkedIn automation lifecycle that:
- Manages dynamic follow-up scheduling (Message 1→2→3)
- Implements deterministic LTFU (Long-Term Follow-Up) rules
- Reuses the existing `POST /api/v1/messages/send-browser` API for all sends
- Uses BullMQ for delayed jobs with strict idempotency
- Uses cron jobs only for lightweight monitoring/recovery
- Provides a dashboard UI for full transparency and manual overrides

### Key Design Principles
1. **Single Source of Truth**: All message sends go through `send-browser` endpoint
2. **Idempotency**: Unique job keys prevent duplicate sends (`lead-${prospectId}-${stage}`)
3. **State Machine**: Clear status transitions with audit trails
4. **Human-in-the-Loop**: Manual actions always possible (pause, force send, reschedule)
5. **Graceful Degradation**: Failed jobs retry with backoff; stuck jobs caught by cron

---

## 2. Current Architecture Analysis

### ✅ What You Already Have

#### A. Message Sending API
**Endpoint:** `POST /api/v1/messages/send-browser`
- Located in: `src/modules/messages/browser-message.controller.ts`
- Uses Playwright for browser automation
- Supports AI message generation
- Updates prospect `lastMessageAt` field

#### B. Existing Cron System
**Location:** `src/crons/`
- `process-message-sending.ts`: Sends messages (runs 9:30 AM, 1 PM, 4:30 PM + every 30 min)
- Already has timing logic: Message 1→2 (3 days), Message 2→3 (4 days), After 3 (7 days)
- Uses direct Prisma queries (no queue)

#### C. BullMQ Infrastructure
- **Queues:** `message.queue.ts`, `scraper.queue.ts`, etc.
- **Workers:** `src/workers/index.ts` (scraper and search automation workers)
- **Redis:** `src/config/redis.ts` configured with retry strategy
- **Current Usage:** Mainly for scraping, not message automation

#### D. Prisma Schema (Current)
- `Prospect` model has:
  - Status tracking: `status`, `sentFirstMessage`, `sentSecondMessage`, `sentThirdMessage`
  - Timing: `nextFollowUpDate`, `firstMessageSentAt`, `secondMessageSentAt`, `thirdMessageSentAt`
  - Enrichment: `adjustedMessage1/2/3`, `messagesGeneratedAt`
  - Lead statuses: `HOT_LEAD`, `QUALIFICATION`, `LTFU`, `REVIEW`, `DQ`
- Missing: Automation control fields, audit log table

---

### ❌ What Needs to Be Added/Changed

#### Schema Gaps
1. **No `pausedAutomation` flag** - can't pause per-lead automation
2. **No `reviewRequired` flag** - can't flag leads for manual review
3. **No `followUpStage` enum** - unclear which stage lead is in
4. **No `LeadAutomationEvent` table** - no audit trail for automation actions
5. **No `failedAttempts` counter** - can't track retry failures
6. **No `scheduledJobId` reference** - can't track BullMQ job IDs

#### Queue Gaps
1. **No message queue workers** - `message.queue.ts` exists but no worker consumes it
2. **No idempotency keys** - duplicate jobs can be created
3. **No delayed job scheduling** - current cron uses direct DB queries

#### Cron Gaps
1. **Cron does too much** - directly sends messages instead of enqueueing
2. **No stuck job recovery** - if queue job fails, no recovery mechanism
3. **No monitoring/alerting** - can't see queue health

---

## 3. Prisma Schema Extensions

### A. Add New Fields to `Prospect` Model

```prisma
model Prospect {
  // ... existing fields ...

  // ============================================================================
  // AUTOMATION LIFECYCLE FIELDS
  // ============================================================================
  
  // Automation Control
  pausedAutomation    Boolean   @default(false)  // User paused automation for this lead
  reviewRequired      Boolean   @default(false)  // System flagged for manual review
  automationPausedAt  DateTime?                   // When automation was paused
  automationPausedBy  String?                     // User ID who paused it
  
  // Follow-Up Stage Tracking
  followUpStage       FollowUpStage @default(NO_MESSAGE_SENT)  // Current automation stage
  messageSequence     Int           @default(0)                 // 0, 1, 2, 3
  
  // Scheduling & Retry
  lastMessageSentAt   DateTime?     // Most recent automated message sent
  nextFollowUpAt      DateTime?     // Calculated next follow-up (replaces nextFollowUpDate)
  scheduledJobId      String?       // BullMQ job ID for next scheduled send
  failedAttempts      Int           @default(0)  // Count of consecutive failures
  lastFailureReason   String?       @db.Text     // Most recent error message
  
  // LTFU Classification
  leadStatus          LeadStatus    @default(UNQUALIFIED)  // Hot/Qualified/LTFU/Review/DQ
  leadStatusUpdatedAt DateTime?                             // When status was last changed
  leadStatusUpdatedBy String?                               // User ID who changed it
  
  // Relations
  automationEvents    LeadAutomationEvent[]
  
  // Indexes
  @@index([pausedAutomation])
  @@index([reviewRequired])
  @@index([followUpStage])
  @@index([nextFollowUpAt])
  @@index([leadStatus])
}

// ============================================================================
// NEW ENUMS
// ============================================================================

enum FollowUpStage {
  NO_MESSAGE_SENT      // Initial state (before Message 1)
  MESSAGE_1_SENT       // After Message 1, waiting 3 days
  MESSAGE_2_SENT       // After Message 2, waiting 4 days
  MESSAGE_3_SENT       // After Message 3, applying LTFU rules
  LTFU_ACTIVE          // In long-term follow-up cycle
  REPLIED              // Prospect replied (automation stops)
  DISQUALIFIED         // Marked as DQ (automation stops)
  MANUAL_REVIEW        // Awaiting human decision
}

enum LeadStatus {
  UNQUALIFIED          // Default - not yet qualified
  HOT_LEAD             // High priority - 1 day LTFU
  QUALIFIED            // Good fit - 2 day LTFU
  LTFU                 // Long-term - 35 day LTFU
  REVIEW               // Needs manual review - no auto-send
  DISQUALIFIED         // DQ - automation stops
}

// ============================================================================
// NEW AUDIT LOG TABLE
// ============================================================================

model LeadAutomationEvent {
  id          String   @id @default(uuid())
  
  prospectId  String
  prospect    Prospect @relation(fields: [prospectId], references: [id], onDelete: Cascade)
  
  // Event Details
  eventType   AutomationEventType
  eventData   Json?                    // Flexible JSON for event-specific data
  
  // Status Tracking
  fromStatus  String?                  // Previous status (if status change)
  toStatus    String?                  // New status (if status change)
  fromStage   FollowUpStage?           // Previous stage (if stage change)
  toStage     FollowUpStage?           // New stage (if stage change)
  
  // Scheduling
  scheduledFor DateTime?               // When job was scheduled to run
  executedAt   DateTime?               // When job actually ran
  nextFollowUpAt DateTime?             // Calculated next follow-up
  
  // Error Handling
  success      Boolean   @default(true)
  errorMessage String?   @db.Text
  retryCount   Int       @default(0)
  
  // Job Tracking
  jobId        String?                 // BullMQ job ID
  triggeredBy  String?                 // 'CRON' | 'MANUAL' | 'QUEUE' | user ID
  
  // Timestamps
  createdAt    DateTime  @default(now())
  
  // Indexes
  @@index([prospectId])
  @@index([eventType])
  @@index([scheduledFor])
  @@index([executedAt])
  @@index([success])
}

enum AutomationEventType {
  MESSAGE_SCHEDULED        // Job added to queue
  MESSAGE_SENT             // Message successfully sent
  MESSAGE_FAILED           // Send failed (will retry)
  MESSAGE_RETRY            // Retry attempt
  STAGE_TRANSITION         // Stage changed (e.g., MESSAGE_1_SENT → MESSAGE_2_SENT)
  STATUS_CHANGED           // Lead status changed (e.g., UNQUALIFIED → QUALIFIED)
  AUTOMATION_PAUSED        // User paused automation
  AUTOMATION_RESUMED       // User resumed automation
  MANUAL_SEND              // User manually sent message
  MANUAL_RESCHEDULE        // User rescheduled follow-up
  LTFU_SCHEDULED           // LTFU follow-up scheduled
  REVIEW_FLAGGED           // Flagged for manual review
  REPLIED                  // Prospect replied (automation stops)
  DISQUALIFIED             // Marked as DQ
  STUCK_JOB_RECOVERED      // Cron recovered stuck job
}
```

### B. Migration Script

```sql
-- Add automation fields to Prospect table
ALTER TABLE "Prospect" 
  ADD COLUMN "pausedAutomation" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "reviewRequired" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "automationPausedAt" TIMESTAMP,
  ADD COLUMN "automationPausedBy" TEXT,
  ADD COLUMN "followUpStage" TEXT NOT NULL DEFAULT 'NO_MESSAGE_SENT',
  ADD COLUMN "messageSequence" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lastMessageSentAt" TIMESTAMP,
  ADD COLUMN "nextFollowUpAt" TIMESTAMP,
  ADD COLUMN "scheduledJobId" TEXT,
  ADD COLUMN "failedAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lastFailureReason" TEXT,
  ADD COLUMN "leadStatus" TEXT NOT NULL DEFAULT 'UNQUALIFIED',
  ADD COLUMN "leadStatusUpdatedAt" TIMESTAMP,
  ADD COLUMN "leadStatusUpdatedBy" TEXT;

-- Create indexes
CREATE INDEX "Prospect_pausedAutomation_idx" ON "Prospect"("pausedAutomation");
CREATE INDEX "Prospect_reviewRequired_idx" ON "Prospect"("reviewRequired");
CREATE INDEX "Prospect_followUpStage_idx" ON "Prospect"("followUpStage");
CREATE INDEX "Prospect_nextFollowUpAt_idx" ON "Prospect"("nextFollowUpAt");
CREATE INDEX "Prospect_leadStatus_idx" ON "Prospect"("leadStatus");

-- Create LeadAutomationEvent table
CREATE TABLE "LeadAutomationEvent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "prospectId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "eventData" JSONB,
  "fromStatus" TEXT,
  "toStatus" TEXT,
  "fromStage" TEXT,
  "toStage" TEXT,
  "scheduledFor" TIMESTAMP,
  "executedAt" TIMESTAMP,
  "nextFollowUpAt" TIMESTAMP,
  "success" BOOLEAN NOT NULL DEFAULT true,
  "errorMessage" TEXT,
  "retryCount" INTEGER NOT NULL DEFAULT 0,
  "jobId" TEXT,
  "triggeredBy" TEXT,
  "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("prospectId") REFERENCES "Prospect"("id") ON DELETE CASCADE
);

-- Create indexes for LeadAutomationEvent
CREATE INDEX "LeadAutomationEvent_prospectId_idx" ON "LeadAutomationEvent"("prospectId");
CREATE INDEX "LeadAutomationEvent_eventType_idx" ON "LeadAutomationEvent"("eventType");
CREATE INDEX "LeadAutomationEvent_scheduledFor_idx" ON "LeadAutomationEvent"("scheduledFor");
CREATE INDEX "LeadAutomationEvent_executedAt_idx" ON "LeadAutomationEvent"("executedAt");
CREATE INDEX "LeadAutomationEvent_success_idx" ON "LeadAutomationEvent"("success");

-- Migrate existing data
UPDATE "Prospect" 
SET 
  "followUpStage" = CASE 
    WHEN "sentThirdMessage" = true THEN 'MESSAGE_3_SENT'
    WHEN "sentSecondMessage" = true THEN 'MESSAGE_2_SENT'
    WHEN "sentFirstMessage" = true THEN 'MESSAGE_1_SENT'
    ELSE 'NO_MESSAGE_SENT'
  END,
  "messageSequence" = CASE 
    WHEN "sentThirdMessage" = true THEN 3
    WHEN "sentSecondMessage" = true THEN 2
    WHEN "sentFirstMessage" = true THEN 1
    ELSE 0
  END,
  "lastMessageSentAt" = COALESCE("thirdMessageSentAt", "secondMessageSentAt", "firstMessageSentAt"),
  "nextFollowUpAt" = "nextFollowUpDate",
  "leadStatus" = CASE 
    WHEN "status" = 'HOT_LEAD' THEN 'HOT_LEAD'
    WHEN "status" = 'QUALIFICATION' THEN 'QUALIFIED'
    WHEN "status" = 'LTFU' THEN 'LTFU'
    WHEN "status" = 'REVIEW' THEN 'REVIEW'
    WHEN "status" = 'DQ' THEN 'DISQUALIFIED'
    ELSE 'UNQUALIFIED'
  END;
```

---

## 4. Queue Architecture & Job Design

### A. Queue Structure

```
┌─────────────────────────────────────────────────────────────┐
│                   BullMQ Queue Architecture                 │
└─────────────────────────────────────────────────────────────┘

Queue 1: follow-up-scheduler (High Priority)
├─ Job Type: "schedule-follow-up"
├─ Purpose: Calculate next follow-up date and enqueue send job
├─ Trigger: After each successful message send or status change
├─ Idempotency: lead-schedule-${prospectId}-${timestamp}
└─ Delay: Immediate (0ms)

Queue 2: message-sender (Critical)
├─ Job Type: "send-message"
├─ Purpose: Call send-browser API to send message
├─ Trigger: Scheduler queue or manual send
├─ Idempotency: lead-send-${prospectId}-${stage}
└─ Delay: Calculated (3/4/7/35 days based on stage)

Queue 3: status-transition (Medium Priority)
├─ Job Type: "transition-status"
├─ Purpose: Update prospect status and stage after events
├─ Trigger: Message sent, replied, manual override
├─ Idempotency: lead-transition-${prospectId}-${eventId}
└─ Delay: Immediate (0ms)
```

### B. Job Definitions

#### 1. Schedule Follow-Up Job

```typescript
// src/queues/follow-up-scheduler.queue.ts
import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

export const followUpSchedulerQueue = new Queue('follow-up-scheduler', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 5000, // 5 seconds
    },
    removeOnComplete: {
      count: 1000,
      age: 7 * 24 * 3600, // 7 days
    },
    removeOnFail: {
      count: 500,
      age: 14 * 24 * 3600, // 14 days
    },
  },
});

export interface ScheduleFollowUpJobData {
  prospectId: string;
  tenantId: string;
  currentStage: FollowUpStage;
  leadStatus: LeadStatus;
  triggeredBy: 'CRON' | 'MANUAL' | 'MESSAGE_SENT' | string;
}

export async function enqueueFollowUpSchedule(data: ScheduleFollowUpJobData) {
  const jobId = `lead-schedule-${data.prospectId}-${Date.now()}`;
  
  await followUpSchedulerQueue.add('schedule-follow-up', data, {
    jobId,
    priority: 10, // High priority
  });
  
  console.log(`[Follow-Up Scheduler] Enqueued job: ${jobId}`);
  return jobId;
}
```

#### 2. Message Sender Job

```typescript
// src/queues/message-sender.queue.ts
import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

export const messageSenderQueue = new Queue('message-sender', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 60000, // 1 minute between retries
    },
    removeOnComplete: {
      count: 5000,
      age: 30 * 24 * 3600, // 30 days
    },
    removeOnFail: {
      count: 1000,
      age: 60 * 24 * 3600, // 60 days (keep failures longer)
    },
  },
});

export interface SendMessageJobData {
  prospectId: string;
  tenantId: string;
  messageStage: 1 | 2 | 3 | 'LTFU';
  messageContent: string;
  profileUrl: string;
  scheduledFor: string; // ISO date
  triggeredBy: 'CRON' | 'MANUAL' | string;
}

export async function enqueueSendMessage(data: SendMessageJobData, delayMs: number = 0) {
  const stage = typeof data.messageStage === 'number' ? data.messageStage : 'LTFU';
  const jobId = `lead-send-${data.prospectId}-${stage}`;
  
  // Remove any existing job with same ID (idempotency)
  try {
    const existingJob = await messageSenderQueue.getJob(jobId);
    if (existingJob) {
      await existingJob.remove();
      console.log(`[Message Sender] Removed duplicate job: ${jobId}`);
    }
  } catch (err) {
    // Job doesn't exist, that's fine
  }
  
  await messageSenderQueue.add('send-message', data, {
    jobId,
    delay: delayMs,
    priority: 5, // Critical priority
  });
  
  console.log(`[Message Sender] Enqueued job: ${jobId} (delay: ${delayMs}ms)`);
  return jobId;
}
```

#### 3. Status Transition Job

```typescript
// src/queues/status-transition.queue.ts
import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

export const statusTransitionQueue = new Queue('status-transition', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 5,
    backoff: {
      type: 'exponential',
      delay: 3000,
    },
    removeOnComplete: {
      count: 2000,
      age: 14 * 24 * 3600,
    },
    removeOnFail: {
      count: 500,
      age: 30 * 24 * 3600,
    },
  },
});

export interface StatusTransitionJobData {
  prospectId: string;
  tenantId: string;
  event: AutomationEventType;
  fromStatus?: string;
  toStatus?: string;
  fromStage?: FollowUpStage;
  toStage?: FollowUpStage;
  nextFollowUpAt?: string;
  triggeredBy: string;
  metadata?: Record<string, any>;
}

export async function enqueueStatusTransition(data: StatusTransitionJobData) {
  const jobId = `lead-transition-${data.prospectId}-${Date.now()}`;
  
  await statusTransitionQueue.add('transition-status', data, {
    jobId,
    priority: 8, // Medium-high priority
  });
  
  console.log(`[Status Transition] Enqueued job: ${jobId}`);
  return jobId;
}
```

### C. Worker Implementations

#### 1. Follow-Up Scheduler Worker

```typescript
// src/workers/follow-up-scheduler.worker.ts
import { Worker, Job } from 'bullmq';
import { redisConnection } from '../config/redis.js';
import { prisma } from '../db/prisma/client.js';
import { ScheduleFollowUpJobData } from '../queues/follow-up-scheduler.queue.js';
import { enqueueSendMessage } from '../queues/message-sender.queue.js';
import { enqueueStatusTransition } from '../queues/status-transition.queue.js';

// LTFU Rules
const LTFU_DELAYS = {
  HOT_LEAD: 1 * 24 * 60 * 60 * 1000,      // 1 day
  QUALIFIED: 2 * 24 * 60 * 60 * 1000,     // 2 days
  LTFU: 35 * 24 * 60 * 60 * 1000,         // 35 days
  REVIEW: null,                            // No auto-send (manual review)
  UNQUALIFIED: 7 * 24 * 60 * 60 * 1000,   // 7 days (default)
  DISQUALIFIED: null,                      // No auto-send (DQ'd)
};

const STAGE_DELAYS = {
  MESSAGE_1_SENT: 3 * 24 * 60 * 60 * 1000,  // 3 days
  MESSAGE_2_SENT: 4 * 24 * 60 * 60 * 1000,  // 4 days
  MESSAGE_3_SENT: null,                      // Apply LTFU rules
};

export const followUpSchedulerWorker = new Worker(
  'follow-up-scheduler',
  async (job: Job<ScheduleFollowUpJobData>) => {
    const { prospectId, tenantId, currentStage, leadStatus, triggeredBy } = job.data;
    
    console.log(`[Scheduler Worker] Processing: ${prospectId}, stage: ${currentStage}, status: ${leadStatus}`);
    
    // Fetch prospect
    const prospect = await prisma.prospect.findUnique({
      where: { id: prospectId },
      include: { linkedInAccount: true },
    });
    
    if (!prospect) {
      throw new Error(`Prospect not found: ${prospectId}`);
    }
    
    // Check if automation is paused
    if (prospect.pausedAutomation) {
      console.log(`[Scheduler Worker] Automation paused for: ${prospectId}`);
      return { status: 'PAUSED', reason: 'Automation paused by user' };
    }
    
    // Check if review required
    if (prospect.reviewRequired || leadStatus === 'REVIEW') {
      console.log(`[Scheduler Worker] Manual review required for: ${prospectId}`);
      
      // Update prospect
      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          reviewRequired: true,
          leadStatus: 'REVIEW',
          followUpStage: 'MANUAL_REVIEW',
        },
      });
      
      // Log event
      await prisma.leadAutomationEvent.create({
        data: {
          prospectId,
          eventType: 'REVIEW_FLAGGED',
          fromStage: currentStage,
          toStage: 'MANUAL_REVIEW',
          triggeredBy,
          success: true,
        },
      });
      
      return { status: 'REVIEW_REQUIRED' };
    }
    
    // Check if prospect replied
    if (prospect.hasReplied) {
      console.log(`[Scheduler Worker] Prospect replied, stopping automation: ${prospectId}`);
      
      await prisma.prospect.update({
        where: { id: prospectId },
        data: { followUpStage: 'REPLIED' },
      });
      
      await prisma.leadAutomationEvent.create({
        data: {
          prospectId,
          eventType: 'REPLIED',
          fromStage: currentStage,
          toStage: 'REPLIED',
          triggeredBy: 'SYSTEM',
          success: true,
        },
      });
      
      return { status: 'STOPPED', reason: 'Prospect replied' };
    }
    
    // Check if disqualified
    if (leadStatus === 'DISQUALIFIED' || prospect.status === 'DQ') {
      console.log(`[Scheduler Worker] Prospect disqualified, stopping automation: ${prospectId}`);
      
      await prisma.prospect.update({
        where: { id: prospectId },
        data: { followUpStage: 'DISQUALIFIED' },
      });
      
      return { status: 'STOPPED', reason: 'Prospect disqualified' };
    }
    
    // Calculate next follow-up delay and message content
    let delayMs: number | null = null;
    let nextStage: FollowUpStage | null = null;
    let messageContent: string | null = null;
    let messageStage: 1 | 2 | 3 | 'LTFU' = 1;
    
    switch (currentStage) {
      case 'NO_MESSAGE_SENT':
        // Schedule Message 1
        delayMs = 0; // Send immediately
        nextStage = 'MESSAGE_1_SENT';
        messageContent = prospect.adjustedMessage1;
        messageStage = 1;
        break;
        
      case 'MESSAGE_1_SENT':
        // Schedule Message 2 (3 days)
        delayMs = STAGE_DELAYS.MESSAGE_1_SENT;
        nextStage = 'MESSAGE_2_SENT';
        messageContent = prospect.adjustedMessage2;
        messageStage = 2;
        break;
        
      case 'MESSAGE_2_SENT':
        // Schedule Message 3 (4 days)
        delayMs = STAGE_DELAYS.MESSAGE_2_SENT;
        nextStage = 'MESSAGE_3_SENT';
        messageContent = prospect.adjustedMessage3;
        messageStage = 3;
        break;
        
      case 'MESSAGE_3_SENT':
      case 'LTFU_ACTIVE':
        // Apply LTFU rules based on leadStatus
        delayMs = LTFU_DELAYS[leadStatus as keyof typeof LTFU_DELAYS];
        
        if (delayMs === null) {
          // REVIEW or DISQUALIFIED - no auto-send
          await prisma.prospect.update({
            where: { id: prospectId },
            data: {
              reviewRequired: leadStatus === 'REVIEW',
              followUpStage: leadStatus === 'REVIEW' ? 'MANUAL_REVIEW' : 'DISQUALIFIED',
            },
          });
          
          return { 
            status: 'STOPPED', 
            reason: leadStatus === 'REVIEW' ? 'Manual review required' : 'Disqualified' 
          };
        }
        
        nextStage = 'LTFU_ACTIVE';
        // Generate new LTFU message or reuse last message
        messageContent = prospect.adjustedMessage3 || `Hi ${prospect.firstName || prospect.fullName}, just following up on my previous message. Would love to connect!`;
        messageStage = 'LTFU';
        break;
        
      default:
        throw new Error(`Unknown stage: ${currentStage}`);
    }
    
    if (!messageContent) {
      throw new Error(`No message content for stage: ${currentStage}`);
    }
    
    // Calculate scheduled date
    const scheduledFor = new Date(Date.now() + delayMs);
    
    // Enqueue send-message job
    const sendJobId = await enqueueSendMessage(
      {
        prospectId,
        tenantId,
        messageStage,
        messageContent,
        profileUrl: prospect.linkedInUrl,
        scheduledFor: scheduledFor.toISOString(),
        triggeredBy,
      },
      delayMs
    );
    
    // Update prospect with scheduled job ID and next follow-up date
    await prisma.prospect.update({
      where: { id: prospectId },
      data: {
        scheduledJobId: sendJobId,
        nextFollowUpAt: scheduledFor,
      },
    });
    
    // Log event
    await prisma.leadAutomationEvent.create({
      data: {
        prospectId,
        eventType: 'MESSAGE_SCHEDULED',
        fromStage: currentStage,
        toStage: nextStage,
        scheduledFor,
        nextFollowUpAt: scheduledFor,
        jobId: sendJobId,
        triggeredBy,
        success: true,
        eventData: {
          messageStage,
          delayMs,
          leadStatus,
        },
      },
    });
    
    console.log(`[Scheduler Worker] Scheduled message ${messageStage} for ${prospect.fullName}, scheduled at: ${scheduledFor.toISOString()}`);
    
    return {
      status: 'SCHEDULED',
      jobId: sendJobId,
      scheduledFor: scheduledFor.toISOString(),
      messageStage,
    };
  },
  {
    connection: redisConnection,
    concurrency: 5,
  }
);

followUpSchedulerWorker.on('completed', (job) => {
  console.log(`[Scheduler Worker] Job ${job.id} completed:`, job.returnvalue);
});

followUpSchedulerWorker.on('failed', (job, err) => {
  console.error(`[Scheduler Worker] Job ${job?.id} failed:`, err.message);
});

console.log('✅ Follow-Up Scheduler Worker started');
```

#### 2. Message Sender Worker

```typescript
// src/workers/message-sender.worker.ts
import { Worker, Job } from 'bullmq';
import { redisConnection } from '../config/redis.js';
import { prisma } from '../db/prisma/client.js';
import { SendMessageJobData } from '../queues/message-sender.queue.js';
import { enqueueFollowUpSchedule } from '../queues/follow-up-scheduler.queue.js';
import axios from 'axios';

const API_BASE_URL = process.env.API_BASE_URL || 'http://localhost:8000';

export const messageSenderWorker = new Worker(
  'message-sender',
  async (job: Job<SendMessageJobData>) => {
    const { prospectId, tenantId, messageStage, messageContent, profileUrl, triggeredBy } = job.data;
    
    console.log(`[Message Sender Worker] Sending message ${messageStage} to prospect: ${prospectId}`);
    
    // Fetch prospect and check current state
    const prospect = await prisma.prospect.findUnique({
      where: { id: prospectId },
      include: { linkedInAccount: true },
    });
    
    if (!prospect) {
      throw new Error(`Prospect not found: ${prospectId}`);
    }
    
    // Double-check automation isn't paused
    if (prospect.pausedAutomation) {
      console.log(`[Message Sender Worker] Automation paused, skipping send: ${prospectId}`);
      return { status: 'SKIPPED', reason: 'Automation paused' };
    }
    
    // Double-check prospect hasn't replied
    if (prospect.hasReplied) {
      console.log(`[Message Sender Worker] Prospect replied, skipping send: ${prospectId}`);
      return { status: 'SKIPPED', reason: 'Prospect replied' };
    }
    
    try {
      // Call send-browser API
      // NOTE: We need to get auth token for the tenant - in production, use service account or internal auth
      const response = await axios.post(
        `${API_BASE_URL}/api/v1/messages/send-browser`,
        {
          profileUrl,
          message: messageContent,
          profileId: prospect.linkedInId || prospect.attendeeId || prospect.attendeeProviderId,
        },
        {
          headers: {
            'Content-Type': 'application/json',
            // In production: 'Authorization': `Bearer ${serviceAccountToken}`
            // For now: assume internal API call doesn't need auth or use service account
          },
        }
      );
      
      if (!response.data.success) {
        throw new Error(response.data.error || 'Send failed');
      }
      
      console.log(`[Message Sender Worker] Message ${messageStage} sent successfully to: ${prospect.fullName}`);
      
      // Determine next stage
      let nextStage: FollowUpStage;
      let nextLeadStatus = prospect.leadStatus;
      
      if (messageStage === 1) {
        nextStage = 'MESSAGE_1_SENT';
      } else if (messageStage === 2) {
        nextStage = 'MESSAGE_2_SENT';
      } else if (messageStage === 3) {
        nextStage = 'MESSAGE_3_SENT';
        
        // After Message 3, apply LTFU classification if not already set
        if (prospect.leadStatus === 'UNQUALIFIED') {
          // System doesn't know - flag for review
          nextLeadStatus = 'REVIEW';
          nextStage = 'MANUAL_REVIEW';
        }
      } else {
        // LTFU message
        nextStage = 'LTFU_ACTIVE';
      }
      
      // Update prospect
      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          followUpStage: nextStage,
          messageSequence: typeof messageStage === 'number' ? messageStage : prospect.messageSequence,
          lastMessageSentAt: new Date(),
          lastMessageAt: new Date(),
          messagesSentCount: { increment: 1 },
          totalMessageCount: { increment: 1 },
          failedAttempts: 0, // Reset on success
          lastFailureReason: null,
          leadStatus: nextLeadStatus,
          scheduledJobId: null, // Clear scheduled job
          // Update sent flags
          ...(messageStage === 1 && { sentFirstMessage: true, firstMessageSentAt: new Date() }),
          ...(messageStage === 2 && { sentSecondMessage: true, secondMessageSentAt: new Date() }),
          ...(messageStage === 3 && { sentThirdMessage: true, thirdMessageSentAt: new Date() }),
        },
      });
      
      // Log success event
      await prisma.leadAutomationEvent.create({
        data: {
          prospectId,
          eventType: 'MESSAGE_SENT',
          fromStage: prospect.followUpStage,
          toStage: nextStage,
          executedAt: new Date(),
          jobId: job.id,
          triggeredBy,
          success: true,
          eventData: {
            messageStage,
            messageId: response.data.data?.messageId,
          },
        },
      });
      
      // If not in review state, schedule next follow-up
      if (nextStage !== 'MANUAL_REVIEW') {
        await enqueueFollowUpSchedule({
          prospectId,
          tenantId,
          currentStage: nextStage,
          leadStatus: nextLeadStatus,
          triggeredBy: 'MESSAGE_SENT',
        });
      } else {
        console.log(`[Message Sender Worker] Flagged for review: ${prospectId}`);
      }
      
      return {
        status: 'SUCCESS',
        messageStage,
        nextStage,
        sentAt: new Date().toISOString(),
      };
      
    } catch (error: any) {
      console.error(`[Message Sender Worker] Failed to send message ${messageStage} to ${prospect.fullName}:`, error.message);
      
      // Increment failure count
      const failedAttempts = prospect.failedAttempts + 1;
      
      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          failedAttempts,
          lastFailureReason: error.message,
        },
      });
      
      // Log failure event
      await prisma.leadAutomationEvent.create({
        data: {
          prospectId,
          eventType: 'MESSAGE_FAILED',
          fromStage: prospect.followUpStage,
          executedAt: new Date(),
          jobId: job.id,
          triggeredBy,
          success: false,
          errorMessage: error.message,
          retryCount: job.attemptsMade,
          eventData: {
            messageStage,
            failedAttempts,
          },
        },
      });
      
      // Re-throw to trigger BullMQ retry
      throw error;
    }
  },
  {
    connection: redisConnection,
    concurrency: 3, // Limit concurrency to respect LinkedIn rate limits
    limiter: {
      max: 10, // Max 10 messages
      duration: 60000, // Per minute
    },
  }
);

messageSenderWorker.on('completed', (job) => {
  console.log(`[Message Sender Worker] Job ${job.id} completed:`, job.returnvalue);
});

messageSenderWorker.on('failed', (job, err) => {
  console.error(`[Message Sender Worker] Job ${job?.id} failed after ${job?.attemptsMade} attempts:`, err.message);
  
  // If max attempts reached, flag for manual review
  if (job && job.attemptsMade >= 3) {
    const data = job.data as SendMessageJobData;
    prisma.prospect.update({
      where: { id: data.prospectId },
      data: {
        reviewRequired: true,
        followUpStage: 'MANUAL_REVIEW',
      },
    }).then(() => {
      console.log(`[Message Sender Worker] Flagged prospect for manual review after max retries: ${data.prospectId}`);
    });
  }
});

console.log('✅ Message Sender Worker started');
```

#### 3. Status Transition Worker

```typescript
// src/workers/status-transition.worker.ts
import { Worker, Job } from 'bullmq';
import { redisConnection } from '../config/redis.js';
import { prisma } from '../db/prisma/client.js';
import { StatusTransitionJobData } from '../queues/status-transition.queue.js';

export const statusTransitionWorker = new Worker(
  'status-transition',
  async (job: Job<StatusTransitionJobData>) => {
    const { prospectId, event, fromStatus, toStatus, fromStage, toStage, nextFollowUpAt, triggeredBy, metadata } = job.data;
    
    console.log(`[Status Transition Worker] Processing: ${prospectId}, event: ${event}`);
    
    // Fetch prospect
    const prospect = await prisma.prospect.findUnique({
      where: { id: prospectId },
    });
    
    if (!prospect) {
      throw new Error(`Prospect not found: ${prospectId}`);
    }
    
    // Build update data
    const updateData: any = {};
    
    if (toStatus) {
      updateData.leadStatus = toStatus;
      updateData.leadStatusUpdatedAt = new Date();
      updateData.leadStatusUpdatedBy = triggeredBy;
    }
    
    if (toStage) {
      updateData.followUpStage = toStage;
    }
    
    if (nextFollowUpAt) {
      updateData.nextFollowUpAt = new Date(nextFollowUpAt);
    }
    
    // Event-specific updates
    switch (event) {
      case 'AUTOMATION_PAUSED':
        updateData.pausedAutomation = true;
        updateData.automationPausedAt = new Date();
        updateData.automationPausedBy = triggeredBy;
        break;
        
      case 'AUTOMATION_RESUMED':
        updateData.pausedAutomation = false;
        updateData.automationPausedAt = null;
        updateData.automationPausedBy = null;
        break;
        
      case 'REVIEW_FLAGGED':
        updateData.reviewRequired = true;
        updateData.leadStatus = 'REVIEW';
        updateData.followUpStage = 'MANUAL_REVIEW';
        break;
        
      case 'REPLIED':
        updateData.hasReplied = true;
        updateData.followUpStage = 'REPLIED';
        updateData.repliedAt = new Date();
        break;
        
      case 'DISQUALIFIED':
        updateData.status = 'DQ';
        updateData.leadStatus = 'DISQUALIFIED';
        updateData.followUpStage = 'DISQUALIFIED';
        break;
    }
    
    // Update prospect
    await prisma.prospect.update({
      where: { id: prospectId },
      data: updateData,
    });
    
    // Log event
    await prisma.leadAutomationEvent.create({
      data: {
        prospectId,
        eventType: event,
        fromStatus,
        toStatus,
        fromStage,
        toStage,
        nextFollowUpAt: nextFollowUpAt ? new Date(nextFollowUpAt) : null,
        executedAt: new Date(),
        jobId: job.id,
        triggeredBy,
        success: true,
        eventData: metadata,
      },
    });
    
    console.log(`[Status Transition Worker] Updated prospect ${prospectId}: ${event}`);
    
    return {
      status: 'SUCCESS',
      event,
      updatedFields: Object.keys(updateData),
    };
  },
  {
    connection: redisConnection,
    concurrency: 10,
  }
);

statusTransitionWorker.on('completed', (job) => {
  console.log(`[Status Transition Worker] Job ${job.id} completed`);
});

statusTransitionWorker.on('failed', (job, err) => {
  console.error(`[Status Transition Worker] Job ${job?.id} failed:`, err.message);
});

console.log('✅ Status Transition Worker started');
```

### D. Register Workers in Worker Index

```typescript
// src/workers/index.ts (UPDATE)
import { Worker } from 'bullmq';
import { redisConnection, onRedisConnected, onRedisDisconnected } from '../config/redis.js';
import { salesNavScraperWorker } from '../modules/scrapper/scrapper.worker.js';
import { searchAutomationWorker } from './search-automation.worker.js';

// Import new automation workers
import { followUpSchedulerWorker } from './follow-up-scheduler.worker.js';
import { messageSenderWorker } from './message-sender.worker.js';
import { statusTransitionWorker } from './status-transition.worker.js';

console.log('🚀 Starting BullMQ workers...');

// ... existing scraper worker code ...

// Export all workers
export { 
  scraperWorker, 
  searchAutomationWorker,
  followUpSchedulerWorker,
  messageSenderWorker,
  statusTransitionWorker,
};

// Handle graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, closing workers...');
  await scraperWorker.close();
  await searchAutomationWorker.close();
  await followUpSchedulerWorker.close();
  await messageSenderWorker.close();
  await statusTransitionWorker.close();
  console.log('All workers closed');
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('SIGINT received, closing workers...');
  await scraperWorker.close();
  await searchAutomationWorker.close();
  await followUpSchedulerWorker.close();
  await messageSenderWorker.close();
  await statusTransitionWorker.close();
  console.log('All workers closed');
  process.exit(0);
});
```

---

## 5. Message Sending Flow

### A. Complete Flow Diagram

```
┌───────────────────────────────────────────────────────────────────┐
│                    LinkedIn Automation Lifecycle                  │
└───────────────────────────────────────────────────────────────────┘

Stage 1: Initial Setup
├─ Prospect scraped → Status: READY_TO_SEND
├─ Messages generated (adjustedMessage1/2/3)
└─ Trigger: Manual or Cron

Stage 2: Message 1 (Immediate)
├─ Enqueue: follow-up-scheduler → calculate delay (0ms)
├─ Enqueue: message-sender (immediate)
├─ Worker calls: POST /api/v1/messages/send-browser
├─ On Success:
│  ├─ Update: followUpStage = MESSAGE_1_SENT
│  ├─ Update: nextFollowUpAt = now + 3 days
│  ├─ Log: LeadAutomationEvent (MESSAGE_SENT)
│  └─ Enqueue: follow-up-scheduler (for Message 2)
└─ On Failure:
   ├─ Retry: 3 attempts with exponential backoff
   ├─ Log: LeadAutomationEvent (MESSAGE_FAILED)
   └─ After 3 failures: Flag for MANUAL_REVIEW

Stage 3: Message 2 (3 days later)
├─ Delayed Job: message-sender (3 days delay)
├─ Worker calls: POST /api/v1/messages/send-browser
├─ On Success:
│  ├─ Update: followUpStage = MESSAGE_2_SENT
│  ├─ Update: nextFollowUpAt = now + 4 days
│  └─ Enqueue: follow-up-scheduler (for Message 3)
└─ On Failure: Same retry logic

Stage 4: Message 3 (4 days after Message 2)
├─ Delayed Job: message-sender (4 days delay)
├─ Worker calls: POST /api/v1/messages/send-browser
├─ On Success:
│  ├─ Update: followUpStage = MESSAGE_3_SENT
│  ├─ Check leadStatus:
│  │  ├─ If HOT_LEAD → Schedule LTFU in 1 day
│  │  ├─ If QUALIFIED → Schedule LTFU in 2 days
│  │  ├─ If LTFU → Schedule LTFU in 35 days
│  │  ├─ If UNQUALIFIED → Flag for REVIEW (system doesn't know)
│  │  └─ If REVIEW → Stop automation, wait for manual decision
│  └─ Enqueue: follow-up-scheduler (with LTFU rules)
└─ On Failure: Same retry logic

Stage 5: LTFU (Long-Term Follow-Up)
├─ Deterministic Rules:
│  ├─ HOT_LEAD: 1 day intervals
│  ├─ QUALIFIED: 2 day intervals
│  ├─ LTFU: 35 day intervals
│  └─ REVIEW: No auto-send (wait for human)
├─ Delayed Job: message-sender (variable delay)
├─ Message: Reuse adjustedMessage3 or generate new
└─ On Success: Re-enqueue with same LTFU interval

Stage 6: Manual Overrides
├─ User Actions:
│  ├─ Pause Automation → Set pausedAutomation = true, cancel scheduled job
│  ├─ Resume Automation → Set pausedAutomation = false, re-enqueue
│  ├─ Force Send → Enqueue message-sender with 0 delay
│  ├─ Change Lead Status → Update leadStatus, recalculate LTFU delay
│  ├─ Reschedule Follow-Up → Update nextFollowUpAt, re-enqueue job
│  └─ Approve Review → Change leadStatus from REVIEW, re-enqueue scheduler
└─ All actions logged in LeadAutomationEvent

Stage 7: Auto-Stop Conditions
├─ Prospect Replied → hasReplied = true, followUpStage = REPLIED
├─ Disqualified → leadStatus = DISQUALIFIED, stop all jobs
└─ Max Failures (3) → reviewRequired = true, followUpStage = MANUAL_REVIEW
```

### B. Cron Job (Lightweight Monitoring Only)

```typescript
// src/crons/automation-monitor.cron.ts
import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { enqueueFollowUpSchedule } from '../queues/follow-up-scheduler.queue.js';
import { messageSenderQueue } from '../queues/message-sender.queue.js';

/**
 * Automation Monitor Cron
 * Runs every 15 minutes to catch:
 * 1. Overdue follow-ups (nextFollowUpAt passed but no job scheduled)
 * 2. Stuck jobs (scheduledJobId exists but job not found in queue)
 * 3. Failed jobs that need manual review
 */
export function startAutomationMonitorCron() {
  cron.schedule('*/15 * * * *', async () => {
    console.log('[Automation Monitor] Starting scan...');
    
    const now = new Date();
    
    try {
      // 1. Find overdue follow-ups with no scheduled job
      const overdueProspects = await prisma.prospect.findMany({
        where: {
          nextFollowUpAt: {
            lte: now,
          },
          scheduledJobId: null,
          pausedAutomation: false,
          hasReplied: false,
          followUpStage: {
            notIn: ['REPLIED', 'DISQUALIFIED', 'MANUAL_REVIEW'],
          },
        },
        take: 50,
      });
      
      if (overdueProspects.length > 0) {
        console.log(`[Automation Monitor] Found ${overdueProspects.length} overdue prospects, re-enqueueing...`);
        
        for (const prospect of overdueProspects) {
          await enqueueFollowUpSchedule({
            prospectId: prospect.id,
            tenantId: prospect.tenantId,
            currentStage: prospect.followUpStage as any,
            leadStatus: prospect.leadStatus as any,
            triggeredBy: 'CRON_RECOVERY',
          });
          
          await prisma.leadAutomationEvent.create({
            data: {
              prospectId: prospect.id,
              eventType: 'STUCK_JOB_RECOVERED',
              fromStage: prospect.followUpStage as any,
              triggeredBy: 'CRON',
              success: true,
              eventData: {
                reason: 'Overdue follow-up with no scheduled job',
                recoveredAt: now.toISOString(),
              },
            },
          });
        }
      }
      
      // 2. Find prospects with scheduledJobId but job doesn't exist in queue
      const prospectsWithJobs = await prisma.prospect.findMany({
        where: {
          scheduledJobId: { not: null },
          pausedAutomation: false,
          hasReplied: false,
        },
        take: 100,
      });
      
      let stuckJobsRecovered = 0;
      
      for (const prospect of prospectsWithJobs) {
        if (!prospect.scheduledJobId) continue;
        
        // Check if job exists in queue
        const job = await messageSenderQueue.getJob(prospect.scheduledJobId);
        
        if (!job || await job.isCompleted() || await job.isFailed()) {
          // Job is missing, completed, or failed but prospect wasn't updated
          console.log(`[Automation Monitor] Stuck job found for prospect: ${prospect.id}, re-enqueueing...`);
          
          await enqueueFollowUpSchedule({
            prospectId: prospect.id,
            tenantId: prospect.tenantId,
            currentStage: prospect.followUpStage as any,
            leadStatus: prospect.leadStatus as any,
            triggeredBy: 'CRON_RECOVERY',
          });
          
          await prisma.leadAutomationEvent.create({
            data: {
              prospectId: prospect.id,
              eventType: 'STUCK_JOB_RECOVERED',
              fromStage: prospect.followUpStage as any,
              triggeredBy: 'CRON',
              success: true,
              eventData: {
                reason: 'Job missing from queue',
                oldJobId: prospect.scheduledJobId,
                recoveredAt: now.toISOString(),
              },
            },
          });
          
          stuckJobsRecovered++;
        }
      }
      
      if (stuckJobsRecovered > 0) {
        console.log(`[Automation Monitor] Recovered ${stuckJobsRecovered} stuck jobs`);
      }
      
      // 3. Find prospects with high failure count (>= 3) not flagged for review
      const highFailureProspects = await prisma.prospect.findMany({
        where: {
          failedAttempts: { gte: 3 },
          reviewRequired: false,
          followUpStage: { not: 'MANUAL_REVIEW' },
        },
        take: 50,
      });
      
      if (highFailureProspects.length > 0) {
        console.log(`[Automation Monitor] Flagging ${highFailureProspects.length} prospects for manual review (high failure count)`);
        
        for (const prospect of highFailureProspects) {
          await prisma.prospect.update({
            where: { id: prospect.id },
            data: {
              reviewRequired: true,
              followUpStage: 'MANUAL_REVIEW',
              leadStatus: 'REVIEW',
            },
          });
          
          await prisma.leadAutomationEvent.create({
            data: {
              prospectId: prospect.id,
              eventType: 'REVIEW_FLAGGED',
              fromStage: prospect.followUpStage as any,
              toStage: 'MANUAL_REVIEW',
              triggeredBy: 'CRON',
              success: true,
              eventData: {
                reason: 'High failure count',
                failedAttempts: prospect.failedAttempts,
              },
            },
          });
        }
      }
      
      console.log('[Automation Monitor] Scan complete');
      
    } catch (error) {
      console.error('[Automation Monitor] Error:', error);
    }
  });
  
  console.log('✅ Automation Monitor Cron started (runs every 15 minutes)');
}
```

---

## 6. LTFU Logic

### A. Deterministic LTFU Rules

```typescript
// src/services/ltfu-calculator.service.ts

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
          nextFollowUpAt: now, // Doesn't matter, won't auto-send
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
```

---

## 7. Cron Jobs & Monitoring

### A. Updated Cron Registry

```typescript
// src/crons/index.ts (UPDATE)
import { startAutomationMonitorCron } from './automation-monitor.cron.js';

// ... existing imports ...

export function startAllCronJobs() {
  console.log('🕐 Starting all cron jobs...');

  // ... existing crons ...
  
  // NEW: Automation Monitor (lightweight recovery only)
  startAutomationMonitorCron(); // Runs every 15 minutes
  
  console.log('✅ All cron jobs started');
}

export { 
  startAutomationMonitorCron,
  // ... existing exports ...
};
```

### B. Remove Old Message Sending from Cron

**Current:** `src/crons/process-message-sending.ts` directly sends messages
**New:** This cron should be **DEPRECATED** in favor of queue-based system

**Transition Strategy:**
1. Keep old cron disabled initially
2. Deploy queue-based system
3. Monitor for 1 week
4. If stable, delete old cron file

---

## 8. Frontend API Contracts

### A. Lead Dashboard API

#### 1. Get Lead with Automation Status

```typescript
GET /api/v1/prospects/:prospectId/automation-status

Response:
{
  "success": true,
  "data": {
    "prospectId": "uuid",
    "fullName": "John Doe",
    "company": "Tech Corp",
    "status": "MESSAGE_2_SENT",
    
    // Automation State
    "automationState": {
      "isActive": true,              // !pausedAutomation && !reviewRequired
      "isPaused": false,              // pausedAutomation = true
      "needsReview": false,           // reviewRequired = true
      "followUpStage": "MESSAGE_2_SENT",
      "messageSequence": 2,           // 0, 1, 2, 3
      "leadStatus": "UNQUALIFIED",    // HOT_LEAD | QUALIFIED | LTFU | REVIEW | etc.
      "leadStatusLabel": "Unqualified",
      "nextFollowUpAt": "2026-01-20T09:00:00Z",
      "lastMessageSentAt": "2026-01-17T10:30:00Z",
      "failedAttempts": 0,
      "lastFailureReason": null
    },
    
    // Message Timeline
    "messageTimeline": [
      {
        "sequence": 1,
        "status": "SENT",
        "sentAt": "2026-01-14T09:15:00Z",
        "message": "Hi John, I noticed your work at Tech Corp...",
        "wasSuccessful": true
      },
      {
        "sequence": 2,
        "status": "SENT",
        "sentAt": "2026-01-17T10:30:00Z",
        "message": "Following up on my previous message...",
        "wasSuccessful": true
      },
      {
        "sequence": 3,
        "status": "SCHEDULED",
        "scheduledFor": "2026-01-21T09:00:00Z",
        "message": "Just checking in one more time...",
        "wasSuccessful": null
      }
    ],
    
    // Scheduled Job Info
    "scheduledJob": {
      "jobId": "lead-send-uuid-3",
      "scheduledFor": "2026-01-21T09:00:00Z",
      "jobStatus": "DELAYED",  // DELAYED | ACTIVE | COMPLETED | FAILED
      "attemptsRemaining": 3
    },
    
    // LTFU Info (if applicable)
    "ltfuInfo": {
      "isInLTFU": false,
      "ltfuInterval": null,  // "1 day" | "2 days" | "35 days"
      "recommendedAction": "Waiting for Message 3"
    },
    
    // Audit Trail (last 10 events)
    "recentEvents": [
      {
        "id": "event-uuid",
        "eventType": "MESSAGE_SENT",
        "timestamp": "2026-01-17T10:30:00Z",
        "success": true,
        "details": "Message 2 sent successfully"
      },
      {
        "id": "event-uuid-2",
        "eventType": "MESSAGE_SCHEDULED",
        "timestamp": "2026-01-17T10:30:05Z",
        "success": true,
        "details": "Message 3 scheduled for 2026-01-21"
      }
    ]
  }
}
```

#### 2. Pause Automation

```typescript
POST /api/v1/prospects/:prospectId/automation/pause

Body: (optional)
{
  "reason": "Prospect requested to be contacted later"
}

Response:
{
  "success": true,
  "message": "Automation paused for John Doe",
  "data": {
    "prospectId": "uuid",
    "pausedAutomation": true,
    "automationPausedAt": "2026-01-18T14:00:00Z",
    "automationPausedBy": "user-uuid",
    "cancelledJobId": "lead-send-uuid-3"  // Job that was cancelled
  }
}
```

#### 3. Resume Automation

```typescript
POST /api/v1/prospects/:prospectId/automation/resume

Response:
{
  "success": true,
  "message": "Automation resumed for John Doe",
  "data": {
    "prospectId": "uuid",
    "pausedAutomation": false,
    "nextFollowUpAt": "2026-01-19T09:00:00Z",  // Recalculated
    "newJobId": "lead-send-uuid-3-retry"
  }
}
```

#### 4. Force Send Message

```typescript
POST /api/v1/prospects/:prospectId/automation/force-send

Body:
{
  "messageStage": 2  // 1, 2, 3, or "LTFU"
}

Response:
{
  "success": true,
  "message": "Message 2 sent immediately to John Doe",
  "data": {
    "prospectId": "uuid",
    "messageStage": 2,
    "sentAt": "2026-01-18T14:05:00Z",
    "nextFollowUpAt": "2026-01-22T09:00:00Z"
  }
}
```

#### 5. Change Lead Status

```typescript
PUT /api/v1/prospects/:prospectId/lead-status

Body:
{
  "leadStatus": "QUALIFIED"  // HOT_LEAD | QUALIFIED | LTFU | REVIEW | DISQUALIFIED
}

Response:
{
  "success": true,
  "message": "Lead status updated to Qualified",
  "data": {
    "prospectId": "uuid",
    "leadStatus": "QUALIFIED",
    "leadStatusUpdatedAt": "2026-01-18T14:10:00Z",
    "leadStatusUpdatedBy": "user-uuid",
    "ltfuInfo": {
      "nextFollowUpAt": "2026-01-20T09:00:00Z",  // 2 days for QUALIFIED
      "ltfuInterval": "2 days",
      "recommendedAction": "System will automatically follow up in 2 days"
    }
  }
}
```

#### 6. Reschedule Follow-Up

```typescript
POST /api/v1/prospects/:prospectId/automation/reschedule

Body:
{
  "nextFollowUpAt": "2026-01-25T10:00:00Z"
}

Response:
{
  "success": true,
  "message": "Follow-up rescheduled for Jan 25, 2026 10:00 AM",
  "data": {
    "prospectId": "uuid",
    "nextFollowUpAt": "2026-01-25T10:00:00Z",
    "oldJobId": "lead-send-uuid-3",
    "newJobId": "lead-send-uuid-3-rescheduled"
  }
}
```

#### 7. Approve Review (Resolve REVIEW Status)

```typescript
POST /api/v1/prospects/:prospectId/automation/approve-review

Body:
{
  "leadStatus": "QUALIFIED",  // New status (not REVIEW)
  "resumeAutomation": true
}

Response:
{
  "success": true,
  "message": "Review approved, automation resumed with Qualified status",
  "data": {
    "prospectId": "uuid",
    "leadStatus": "QUALIFIED",
    "reviewRequired": false,
    "followUpStage": "MESSAGE_3_SENT",  // Resume from last stage
    "nextFollowUpAt": "2026-01-20T09:00:00Z",
    "newJobId": "lead-send-uuid-ltfu"
  }
}
```

#### 8. Get Bulk Automation Stats

```typescript
GET /api/v1/prospects/automation/stats?tenantId=uuid

Response:
{
  "success": true,
  "data": {
    "totalLeads": 1250,
    "activeAutomation": 980,
    "pausedAutomation": 45,
    "needsReview": 87,
    "disqualified": 138,
    
    "byStage": {
      "NO_MESSAGE_SENT": 120,
      "MESSAGE_1_SENT": 340,
      "MESSAGE_2_SENT": 280,
      "MESSAGE_3_SENT": 180,
      "LTFU_ACTIVE": 60,
      "REPLIED": 150,
      "MANUAL_REVIEW": 87,
      "DISQUALIFIED": 33
    },
    
    "byLeadStatus": {
      "HOT_LEAD": 45,
      "QUALIFIED": 320,
      "LTFU": 180,
      "REVIEW": 87,
      "UNQUALIFIED": 480,
      "DISQUALIFIED": 138
    },
    
    "upcomingFollowUps": {
      "next24Hours": 45,
      "next7Days": 320,
      "next30Days": 580
    },
    
    "queueHealth": {
      "totalJobs": 980,
      "delayedJobs": 960,
      "activeJobs": 15,
      "failedJobs": 5,
      "completedToday": 67
    }
  }
}
```

---

## 9. User Dashboard UX

### A. Lead Detail Page Layout

```
┌────────────────────────────────────────────────────────────────┐
│                      Lead Profile: John Doe                    │
│  Tech Corp • Senior Engineer • San Francisco, CA              │
└────────────────────────────────────────────────────────────────┘

┌────────────────────────────────────────────────────────────────┐
│ 🤖 Automation Status                           [⏸️ PAUSE] [✏️ EDIT] │
├────────────────────────────────────────────────────────────────┤
│                                                                │
│ ● Active  (Next follow-up in 3 days)                         │
│                                                                │
│ Lead Status: 🔥 Qualified                    [Change Status ▼] │
│ Current Stage: Message 2 Sent (2/3)                           │
│ Next Follow-Up: Jan 21, 2026 9:00 AM                          │
│                                                                │
│ LTFU Strategy: 2-day intervals (Qualified leads)             │
│                                                                │
└────────────────────────────────────────────────────────────────┘

┌────────────────────────────────────────────────────────────────┐
│ 💬 Message Timeline                                            │
├────────────────────────────────────────────────────────────────┤
│                                                                │
│ ✅ Message 1 • Jan 14, 2026 9:15 AM                           │
│    "Hi John, I noticed your work at Tech Corp..."             │
│    [View Full Message] [Resend]                               │
│                                                                │
│ ✅ Message 2 • Jan 17, 2026 10:30 AM                          │
│    "Following up on my previous message..."                   │
│    [View Full Message] [Resend]                               │
│                                                                │
│ 📅 Message 3 • Scheduled: Jan 21, 2026 9:00 AM               │
│    "Just checking in one more time..."                        │
│    [View Message] [Send Now] [Reschedule]                     │
│                                                                │
└────────────────────────────────────────────────────────────────┘

┌────────────────────────────────────────────────────────────────┐
│ 📊 Activity Log                                                │
├────────────────────────────────────────────────────────────────┤
│                                                                │
│ ✅ Jan 17, 10:30 AM • Message 2 sent successfully             │
│ 📅 Jan 17, 10:30 AM • Message 3 scheduled for Jan 21          │
│ ✅ Jan 14, 9:15 AM  • Message 1 sent successfully             │
│ 📅 Jan 14, 9:15 AM  • Message 2 scheduled for Jan 17          │
│ 🔄 Jan 13, 8:00 AM  • Lead status changed to Qualified        │
│ 📝 Jan 12, 5:30 PM  • Messages generated by AI                │
│                                                                │
│ [Show More]                                                    │
│                                                                │
└────────────────────────────────────────────────────────────────┘

┌────────────────────────────────────────────────────────────────┐
│ ⚙️ Actions                                                      │
├────────────────────────────────────────────────────────────────┤
│                                                                │
│ [⏸️ Pause Automation]  [🚀 Force Send Now]  [📅 Reschedule]    │
│ [🔥 Change Lead Status]  [📝 Edit Messages]  [❌ Disqualify]   │
│                                                                │
└────────────────────────────────────────────────────────────────┘
```

### B. Bulk Leads Dashboard

```
┌────────────────────────────────────────────────────────────────┐
│ 🤖 Automation Dashboard                         [+ Add Lead]   │
└────────────────────────────────────────────────────────────────┘

┌────────────────────────────────────────────────────────────────┐
│ 📊 Overview Stats                                              │
├────────────────────────────────────────────────────────────────┤
│                                                                │
│  ● Active: 980    ⏸️ Paused: 45    ⚠️ Review: 87    ❌ DQ: 138 │
│                                                                │
│  📅 Upcoming Follow-Ups:                                       │
│     Next 24h: 45  |  Next 7 days: 320  |  Next 30 days: 580  │
│                                                                │
└────────────────────────────────────────────────────────────────┘

┌────────────────────────────────────────────────────────────────┐
│ Filters: [All Leads ▼] [Stage ▼] [Status ▼] [Date ▼] 🔍       │
├────────────────────────────────────────────────────────────────┤
│                                                                │
│ Name          Company      Stage        Status    Next Action │
│────────────────────────────────────────────────────────────────│
│ John Doe      Tech Corp    Message 2    Qualified  3 days     │
│               🔥 QUALIFIED                         [Actions ▼] │
│────────────────────────────────────────────────────────────────│
│ Jane Smith    StartupX     Message 3    Hot Lead   1 day      │
│               🚀 HOT LEAD                          [Actions ▼] │
│────────────────────────────────────────────────────────────────│
│ Bob Johnson   BigCo        LTFU         LTFU        35 days   │
│               📆 LONG-TERM                         [Actions ▼] │
│────────────────────────────────────────────────────────────────│
│ Alice Brown   MegaCorp     Review       ⚠️ REVIEW   Manual    │
│               ⚠️ NEEDS REVIEW                       [Approve]  │
│────────────────────────────────────────────────────────────────│
│                                                                │
│ Showing 1-50 of 1,250 leads                    [1][2][3]...[25]│
│                                                                │
└────────────────────────────────────────────────────────────────┘

Action Menu (Bulk):
├─ [⏸️ Pause Selected]
├─ [▶️ Resume Selected]
├─ [🔥 Change Status (Bulk)]
├─ [📅 Reschedule (Bulk)]
└─ [📊 Export to CSV]
```

### C. Review Queue

```
┌────────────────────────────────────────────────────────────────┐
│ ⚠️ Review Queue (87 leads need your attention)                 │
└────────────────────────────────────────────────────────────────┘

┌────────────────────────────────────────────────────────────────┐
│ Lead: John Doe • Tech Corp                                     │
├────────────────────────────────────────────────────────────────┤
│                                                                │
│ Flagged: Jan 18, 2026 2:00 PM                                 │
│ Reason: Message 3 sent, system needs status assignment        │
│                                                                │
│ Messages Sent: 3/3 ✅                                          │
│ Last Message: Jan 17, 2026 10:30 AM (3 days ago)              │
│ Replies: None                                                  │
│                                                                │
│ 💡 Recommended Action:                                         │
│    Based on profile and engagement, this lead appears:        │
│    • Engaged (opened LinkedIn profile twice)                  │
│    • Industry fit: ✅ Software                                 │
│    • Seniority: ✅ Decision maker                              │
│                                                                │
│ Choose Lead Status:                                            │
│ ○ 🚀 Hot Lead (1-day LTFU)                                    │
│ ● 🔥 Qualified (2-day LTFU)   ← AI Suggestion                │
│ ○ 📆 Long-Term (35-day LTFU)                                  │
│ ○ ❌ Disqualified (Stop automation)                           │
│                                                                │
│ [✅ Approve & Resume]  [⏸️ Keep in Review]  [➡️ Next Lead]     │
│                                                                │
└────────────────────────────────────────────────────────────────┘
```

---

## 10. Implementation Roadmap

### Phase 1: Database Schema (Week 1)
- [ ] Add new fields to Prospect model
- [ ] Create LeadAutomationEvent table
- [ ] Create and run migration
- [ ] Backfill existing prospects with new fields
- [ ] Test migration on staging database

### Phase 2: Queue Infrastructure (Week 1-2)
- [ ] Create follow-up-scheduler queue
- [ ] Create message-sender queue (upgrade existing)
- [ ] Create status-transition queue
- [ ] Implement idempotency logic (unique job keys)
- [ ] Write unit tests for queue operations

### Phase 3: Workers (Week 2-3)
- [ ] Implement follow-up-scheduler worker
- [ ] Implement message-sender worker (integrate send-browser API)
- [ ] Implement status-transition worker
- [ ] Add worker health checks
- [ ] Test retry/backoff logic

### Phase 4: LTFU Logic (Week 3)
- [ ] Create LTFUCalculatorService
- [ ] Integrate LTFU rules into scheduler worker
- [ ] Test all LTFU scenarios (Hot/Qualified/LTFU/Review)
- [ ] Validate delay calculations

### Phase 5: Cron Monitor (Week 4)
- [ ] Create automation-monitor cron
- [ ] Implement overdue follow-up recovery
- [ ] Implement stuck job recovery
- [ ] Test recovery scenarios
- [ ] Deprecate old message-sending cron

### Phase 6: Backend APIs (Week 4-5)
- [ ] Create prospect automation controller
- [ ] Implement all 8 API endpoints (pause/resume/force-send/etc.)
- [ ] Add authorization checks (tenant isolation)
- [ ] Write API tests
- [ ] Document API with Swagger/OpenAPI

### Phase 7: Frontend UI (Week 5-6)
- [ ] Build Lead Detail Page
- [ ] Build Automation Dashboard
- [ ] Build Review Queue
- [ ] Integrate with backend APIs
- [ ] Add real-time updates (WebSocket or polling)

### Phase 8: Testing & QA (Week 6-7)
- [ ] End-to-end testing (full automation flow)
- [ ] Load testing (1000+ concurrent leads)
- [ ] Failure scenario testing (Redis down, API errors)
- [ ] Manual QA on staging

### Phase 9: Deployment (Week 7)
- [ ] Deploy to staging
- [ ] Monitor queue health for 3 days
- [ ] Deploy to production (gradual rollout)
- [ ] Monitor for 7 days
- [ ] Delete old cron-based code

### Phase 10: Documentation (Week 8)
- [ ] User guide (how to use dashboard)
- [ ] Admin guide (troubleshooting, monitoring)
- [ ] API documentation
- [ ] Architecture diagrams

---

## 11. Testing Strategy

### A. Unit Tests

```typescript
// tests/unit/ltfu-calculator.test.ts
describe('LTFUCalculatorService', () => {
  it('should calculate 1 day for HOT_LEAD', () => {
    const result = LTFUCalculatorService.calculateLTFU('HOT_LEAD');
    expect(result.delayMs).toBe(1 * 24 * 60 * 60 * 1000);
    expect(result.canAutoSend).toBe(true);
  });
  
  it('should not auto-send for REVIEW status', () => {
    const result = LTFUCalculatorService.calculateLTFU('REVIEW');
    expect(result.canAutoSend).toBe(false);
  });
});

// tests/unit/queue-idempotency.test.ts
describe('Queue Idempotency', () => {
  it('should remove duplicate job when enqueueing', async () => {
    const data = { prospectId: 'test-1', /* ... */ };
    
    await enqueueSendMessage(data, 0);
    await enqueueSendMessage(data, 0); // Duplicate
    
    const jobs = await messageSenderQueue.getJobs(['delayed', 'waiting']);
    expect(jobs.length).toBe(1); // Only one job
  });
});
```

### B. Integration Tests

```typescript
// tests/integration/message-flow.test.ts
describe('Message Automation Flow', () => {
  it('should send Message 1 → schedule Message 2', async () => {
    // Create test prospect
    const prospect = await createTestProspect({
      status: 'READY_TO_SEND',
      adjustedMessage1: 'Test message',
    });
    
    // Enqueue scheduler
    await enqueueFollowUpSchedule({
      prospectId: prospect.id,
      currentStage: 'NO_MESSAGE_SENT',
      leadStatus: 'UNQUALIFIED',
      triggeredBy: 'TEST',
    });
    
    // Wait for scheduler worker
    await delay(1000);
    
    // Check prospect updated
    const updated = await prisma.prospect.findUnique({ where: { id: prospect.id } });
    expect(updated.followUpStage).toBe('MESSAGE_1_SENT');
    expect(updated.nextFollowUpAt).toBeDefined();
    
    // Check Message 2 scheduled
    const jobs = await messageSenderQueue.getJobs(['delayed']);
    expect(jobs.length).toBeGreaterThan(0);
  });
});
```

### C. E2E Tests

```typescript
// tests/e2e/automation-lifecycle.test.ts
describe('Complete Automation Lifecycle', () => {
  it('should complete full Message 1→2→3→LTFU flow', async () => {
    // This test takes ~1 minute with mocked delays
    
    // 1. Create prospect
    const prospect = await createTestProspect({
      status: 'READY_TO_SEND',
      adjustedMessage1: 'Message 1',
      adjustedMessage2: 'Message 2',
      adjustedMessage3: 'Message 3',
    });
    
    // 2. Mock send-browser API
    nock('http://localhost:8000')
      .post('/api/v1/messages/send-browser')
      .times(3)
      .reply(200, { success: true });
    
    // 3. Start flow
    await enqueueFollowUpSchedule({
      prospectId: prospect.id,
      currentStage: 'NO_MESSAGE_SENT',
      leadStatus: 'QUALIFIED',
      triggeredBy: 'TEST',
    });
    
    // 4. Wait for all 3 messages (with fast-forwarded time)
    await fastForward(7 * 24 * 60 * 60 * 1000); // 7 days
    
    // 5. Verify final state
    const final = await prisma.prospect.findUnique({ where: { id: prospect.id } });
    expect(final.followUpStage).toBe('LTFU_ACTIVE');
    expect(final.sentFirstMessage).toBe(true);
    expect(final.sentSecondMessage).toBe(true);
    expect(final.sentThirdMessage).toBe(true);
    expect(final.messagesSentCount).toBe(3);
    
    // 6. Check LTFU scheduled (2 days for QUALIFIED)
    expect(final.nextFollowUpAt).toBeDefined();
    const ltfuDelay = new Date(final.nextFollowUpAt).getTime() - Date.now();
    expect(ltfuDelay).toBeCloseTo(2 * 24 * 60 * 60 * 1000, -4); // ~2 days
  });
});
```

---

## 12. Deployment Checklist

### Pre-Deployment
- [ ] Redis server provisioned (Upstash, Render Redis, etc.)
- [ ] Environment variables set (REDIS_URL, API_BASE_URL)
- [ ] Database migration tested on staging
- [ ] All workers start without errors
- [ ] Queue dashboards accessible (BullMQ UI)

### Deployment Steps
1. **Deploy Database Migration**
   ```bash
   npm run prisma:migrate:deploy
   ```

2. **Deploy Backend Code**
   ```bash
   npm run build
   npm start
   ```

3. **Verify Workers Started**
   ```
   ✅ Follow-Up Scheduler Worker started
   ✅ Message Sender Worker started
   ✅ Status Transition Worker started
   ```

4. **Enable Cron Jobs**
   ```
   ✅ Automation Monitor Cron started (runs every 15 minutes)
   ```

5. **Monitor First 24 Hours**
   - Check queue health: `GET /api/v1/prospects/automation/stats`
   - Monitor logs for errors
   - Verify messages being sent
   - Check audit log entries

### Post-Deployment
- [ ] Run smoke tests on production
- [ ] Monitor failed jobs in BullMQ UI
- [ ] Check Sentry/error tracking for exceptions
- [ ] Verify LTFU calculations working
- [ ] Test manual actions (pause/resume/force-send)

### Rollback Plan
If critical issues:
1. Pause all automation: Set `pausedAutomation = true` for all leads
2. Stop workers: `SIGTERM` to worker processes
3. Drain queues: `await queue.drain()`
4. Rollback database migration if needed
5. Revert to old cron-based system temporarily

---

## Next Steps

1. **Review this plan** with your team
2. **Prioritize phases** - you can start with Phase 1-3 and deploy incrementally
3. **Set up monitoring** - BullMQ UI, Sentry, DataDog, etc.
4. **Create tickets** - break down each phase into Jira/GitHub issues
5. **Start coding!** 🚀

---

## Questions & Clarifications

**Q: What if a prospect replies while a message is scheduled?**  
A: Webhook handler sets `hasReplied = true`, scheduler worker checks this before sending and stops automation.

**Q: How do we handle API rate limits?**  
A: Message sender worker has `limiter: { max: 10, duration: 60000 }` (10 messages/minute), and concurrency is limited to 3.

**Q: What if Redis goes down?**  
A: Workers will retry connection (configured in `redis.ts`). Cron monitor will catch any stuck jobs after 15 min and re-enqueue when Redis recovers.

**Q: Can we preview messages before auto-send?**  
A: Yes! Set `leadStatus = REVIEW` for any prospect, and system will flag for manual approval before sending.

**Q: How do we migrate existing prospects?**  
A: Migration script (included above) backfills `followUpStage`, `messageSequence`, and `nextFollowUpAt` from existing fields.

---

**End of Implementation Plan** 🎉
