# LinkedIn Automation Lifecycle - Realistic Implementation Plan

**Status:** Documentation Only - No Code Implemented Yet  
**Date:** January 13, 2026  
**Starting Point:** Only README files exist, no automation lifecycle code

---

## 📋 Current State Assessment

### ✅ What EXISTS (Working Code)
1. **Message Sending API**: `POST /api/v1/messages/send-browser` ✅
   - Location: `src/modules/messages/browser-message.controller.ts`
   - Uses Playwright for browser automation
   - Fully functional

2. **Cron-Based Message Sending**: `src/crons/process-message-sending.ts` ✅
   - Currently sends messages directly via cron
   - Uses `linkedinService.sendMessageToConnectedUser()` (Unipile API)
   - **Will be replaced** by queue-based system

3. **Database Schema**: Basic Prospect model ✅
   - Has: `sentFirstMessage`, `sentSecondMessage`, `sentThirdMessage`
   - Has: `nextFollowUpDate` (will rename to `nextFollowUpAt`)
   - Has: `adjustedMessage1/2/3` (message content)
   - **Missing**: Automation lifecycle fields (see below)

4. **BullMQ Infrastructure**: ✅
   - Redis connection configured
   - Queue pattern established (scraper, connection queues exist)
   - Worker pattern established

### ❌ What DOESN'T EXIST (Need to Build)
1. **Database Schema Extensions**: ❌
   - No `pausedAutomation`, `reviewRequired` flags
   - No `followUpStage`, `messageSequence` fields
   - No `leadStatus` enum (HOT_LEAD, QUALIFIED, LTFU, REVIEW)
   - No `LeadAutomationEvent` audit table
   - No `scheduledJobId`, `failedAttempts` tracking

2. **Queue Files**: ❌
   - No `follow-up-scheduler.queue.ts`
   - No `message-sender.queue.ts` (different from existing `message.queue.ts`)
   - No `status-transition.queue.ts`

3. **Worker Files**: ❌
   - No `follow-up-scheduler.worker.ts`
   - No `message-sender.worker.ts`
   - No `status-transition.worker.ts`

4. **Service Files**: ❌
   - No `ltfu-calculator.service.ts`
   - No `automation.service.ts` (for lifecycle, not connection automation)

5. **Controller Files**: ❌
   - No `prospect-automation.controller.ts` (8 endpoints needed)
   - Existing `automation.controller.ts` is for ConnectionAutomation only

6. **Cron Files**: ❌
   - No `automation-monitor.cron.ts` (recovery cron)

7. **Frontend UI**: ❌
   - No automation dashboard
   - No lead detail page with automation status
   - No review queue

---

## 🎯 Implementation Strategy

### Phase 1: Database Foundation (Week 1, Days 1-2)
**Goal:** Add all required database fields and tables

### Phase 2: Queue Infrastructure (Week 1, Days 3-4)
**Goal:** Create 3 queues with idempotency

### Phase 3: Workers (Week 2, Days 1-3)
**Goal:** Implement 3 workers that process jobs

### Phase 4: LTFU Logic (Week 2, Day 4)
**Goal:** Implement LTFU calculator service

### Phase 5: Cron Monitor (Week 2, Day 5)
**Goal:** Create recovery cron for stuck jobs

### Phase 6: Backend APIs (Week 3, Days 1-3)
**Goal:** Create 8 automation endpoints

### Phase 7: Integration & Testing (Week 3, Days 4-5)
**Goal:** Test end-to-end flow

### Phase 8: Frontend UI (Week 4)
**Goal:** Build dashboard and lead detail pages

---

## 📝 Detailed Implementation Steps

### **PHASE 1: Database Schema Extensions**

#### Step 1.1: Update Prisma Schema

**File:** `src/db/prisma/schema.prisma`

**Add to Prospect model:**
```prisma
model Prospect {
  // ... existing fields ...

  // ============================================================================
  // AUTOMATION LIFECYCLE FIELDS (NEW)
  // ============================================================================
  
  // Automation Control
  pausedAutomation    Boolean   @default(false)
  reviewRequired      Boolean   @default(false)
  automationPausedAt  DateTime?
  automationPausedBy  String?
  
  // Follow-Up Stage Tracking
  followUpStage       FollowUpStage @default(NO_MESSAGE_SENT)
  messageSequence     Int           @default(0)
  
  // Scheduling & Retry
  lastMessageSentAt   DateTime?
  nextFollowUpAt    DateTime?  // Rename from nextFollowUpDate
  scheduledJobId    String?
  failedAttempts    Int       @default(0)
  lastFailureReason String?   @db.Text
  
  // LTFU Classification
  leadStatus          LeadStatus @default(UNQUALIFIED)
  leadStatusUpdatedAt DateTime?
  leadStatusUpdatedBy String?
  
  // Relations
  automationEvents    LeadAutomationEvent[]
  
  // Indexes
  @@index([pausedAutomation])
  @@index([reviewRequired])
  @@index([followUpStage])
  @@index([nextFollowUpAt])
  @@index([leadStatus])
}
```

**Add new enums:**
```prisma
enum FollowUpStage {
  NO_MESSAGE_SENT
  MESSAGE_1_SENT
  MESSAGE_2_SENT
  MESSAGE_3_SENT
  LTFU_ACTIVE
  REPLIED
  DISQUALIFIED
  MANUAL_REVIEW
}

enum LeadStatus {
  UNQUALIFIED
  HOT_LEAD
  QUALIFIED
  LTFU
  REVIEW
  DISQUALIFIED
}
```

**Add new table:**
```prisma
model LeadAutomationEvent {
  id              String              @id @default(uuid())
  prospectId      String
  prospect        Prospect            @relation(fields: [prospectId], references: [id], onDelete: Cascade)
  eventType       AutomationEventType
  eventData       Json?
  fromStatus      String?
  toStatus        String?
  fromStage       FollowUpStage?
  toStage         FollowUpStage?
  scheduledFor    DateTime?
  executedAt      DateTime?
  nextFollowUpAt  DateTime?
  success         Boolean             @default(true)
  errorMessage    String?             @db.Text
  retryCount      Int                 @default(0)
  jobId           String?
  triggeredBy     String?
  createdAt       DateTime            @default(now())
  
  @@index([prospectId])
  @@index([eventType])
  @@index([scheduledFor])
  @@index([executedAt])
  @@index([success])
}

enum AutomationEventType {
  MESSAGE_SCHEDULED
  MESSAGE_SENT
  MESSAGE_FAILED
  MESSAGE_RETRY
  STAGE_TRANSITION
  STATUS_CHANGED
  AUTOMATION_PAUSED
  AUTOMATION_RESUMED
  MANUAL_SEND
  MANUAL_RESCHEDULE
  LTFU_SCHEDULED
  REVIEW_FLAGGED
  REPLIED
  DISQUALIFIED
  STUCK_JOB_RECOVERED
}
```

#### Step 1.2: Create Migration

```bash
cd backend
npm run prisma:generate
npx prisma migrate dev --name add_automation_lifecycle
```

#### Step 1.3: Create Data Migration Script

**File:** `scripts/migrate-prospect-automation-fields.ts`

```typescript
import { PrismaClient } from '../src/generated/prisma/index.js';

const prisma = new PrismaClient();

async function migrateProspectData() {
  console.log('🔄 Migrating existing prospects to automation lifecycle...');
  
  const prospects = await prisma.prospect.findMany({
    where: {
      OR: [
        { sentFirstMessage: true },
        { sentSecondMessage: true },
        { sentThirdMessage: true },
      ],
    },
  });
  
  console.log(`Found ${prospects.length} prospects to migrate`);
  
  for (const prospect of prospects) {
    let followUpStage = 'NO_MESSAGE_SENT';
    let messageSequence = 0;
    
    if (prospect.sentThirdMessage) {
      followUpStage = 'MESSAGE_3_SENT';
      messageSequence = 3;
    } else if (prospect.sentSecondMessage) {
      followUpStage = 'MESSAGE_2_SENT';
      messageSequence = 2;
    } else if (prospect.sentFirstMessage) {
      followUpStage = 'MESSAGE_1_SENT';
      messageSequence = 1;
    }
    
    const lastMessageSentAt = prospect.thirdMessageSentAt || 
                              prospect.secondMessageSentAt || 
                              prospect.firstMessageSentAt;
    
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        followUpStage: followUpStage as any,
        messageSequence,
        lastMessageSentAt,
        nextFollowUpAt: prospect.nextFollowUpDate,
        leadStatus: prospect.status === 'HOT_LEAD' ? 'HOT_LEAD' :
                   prospect.status === 'QUALIFICATION' ? 'QUALIFIED' :
                   prospect.status === 'LTFU' ? 'LTFU' :
                   prospect.status === 'REVIEW' ? 'REVIEW' :
                   prospect.status === 'DQ' ? 'DISQUALIFIED' :
                   'UNQUALIFIED',
      },
    });
  }
  
  console.log('✅ Migration complete');
}

migrateProspectData()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
```

**Run migration:**
```bash
npx tsx scripts/migrate-prospect-automation-fields.ts
```

---

### **PHASE 2: Queue Infrastructure**

#### Step 2.1: Create Follow-Up Scheduler Queue

**File:** `src/queues/follow-up-scheduler.queue.ts`

```typescript
import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

export interface ScheduleFollowUpJobData {
  prospectId: string;
  tenantId: string;
  currentStage: 'NO_MESSAGE_SENT' | 'MESSAGE_1_SENT' | 'MESSAGE_2_SENT' | 'MESSAGE_3_SENT' | 'LTFU_ACTIVE';
  leadStatus: 'HOT_LEAD' | 'QUALIFIED' | 'LTFU' | 'REVIEW' | 'UNQUALIFIED' | 'DISQUALIFIED';
  triggeredBy: 'CRON' | 'MANUAL' | 'MESSAGE_SENT' | string;
}

export const followUpSchedulerQueue = new Queue('follow-up-scheduler', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 5000,
    },
    removeOnComplete: {
      count: 1000,
      age: 7 * 24 * 3600,
    },
    removeOnFail: {
      count: 500,
      age: 14 * 24 * 3600,
    },
  },
});

export async function enqueueFollowUpSchedule(data: ScheduleFollowUpJobData) {
  const jobId = `lead-schedule-${data.prospectId}-${Date.now()}`;
  
  await followUpSchedulerQueue.add('schedule-follow-up', data, {
    jobId,
    priority: 10,
  });
  
  console.log(`[Follow-Up Scheduler] Enqueued job: ${jobId}`);
  return jobId;
}
```

#### Step 2.2: Create Message Sender Queue

**File:** `src/queues/message-sender.queue.ts`

```typescript
import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

export interface SendMessageJobData {
  prospectId: string;
  tenantId: string;
  messageStage: 1 | 2 | 3 | 'LTFU';
  messageContent: string;
  profileUrl: string;
  scheduledFor: string; // ISO date
  triggeredBy: 'CRON' | 'MANUAL' | string;
}

export const messageSenderQueue = new Queue('message-sender', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 60000, // 1 minute
    },
    removeOnComplete: {
      count: 5000,
      age: 30 * 24 * 3600,
    },
    removeOnFail: {
      count: 1000,
      age: 60 * 24 * 3600,
    },
  },
});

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
    priority: 5,
  });
  
  console.log(`[Message Sender] Enqueued job: ${jobId} (delay: ${delayMs}ms)`);
  return jobId;
}
```

#### Step 2.3: Create Status Transition Queue

**File:** `src/queues/status-transition.queue.ts`

```typescript
import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

export interface StatusTransitionJobData {
  prospectId: string;
  tenantId: string;
  event: 'MESSAGE_SCHEDULED' | 'MESSAGE_SENT' | 'MESSAGE_FAILED' | 'AUTOMATION_PAUSED' | 'AUTOMATION_RESUMED' | 'STATUS_CHANGED' | 'REVIEW_FLAGGED' | 'REPLIED' | 'DISQUALIFIED';
  fromStatus?: string;
  toStatus?: string;
  fromStage?: string;
  toStage?: string;
  nextFollowUpAt?: string;
  triggeredBy: string;
  metadata?: Record<string, any>;
}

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

export async function enqueueStatusTransition(data: StatusTransitionJobData) {
  const jobId = `lead-transition-${data.prospectId}-${Date.now()}`;
  
  await statusTransitionQueue.add('transition-status', data, {
    jobId,
    priority: 8,
  });
  
  console.log(`[Status Transition] Enqueued job: ${jobId}`);
  return jobId;
}
```

#### Step 2.4: Update Queue Index

**File:** `src/queues/index.ts`

```typescript
export { scraperQueue } from './scraper.queue.js';
export { connectionQueue } from './connection.queue.js';
export { enrichmentQueue } from './enrichment.queue.js';
export { messageQueue } from './message.queue.js';
export { sequencerQueue } from './sequencer.queue.js';
export { searchAutomationQueue } from './search-automation.queue.js';

// NEW: Automation lifecycle queues
export { followUpSchedulerQueue, enqueueFollowUpSchedule } from './follow-up-scheduler.queue.js';
export { messageSenderQueue, enqueueSendMessage } from './message-sender.queue.js';
export { statusTransitionQueue, enqueueStatusTransition } from './status-transition.queue.js';
```

---

### **PHASE 3: Workers**

#### Step 3.1: Create Follow-Up Scheduler Worker

**File:** `src/workers/follow-up-scheduler.worker.ts`

```typescript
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
  REVIEW: null,                            // No auto-send
  UNQUALIFIED: null,                       // No auto-send (needs qualification)
  DISQUALIFIED: null,                      // No auto-send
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
      
      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          reviewRequired: true,
          leadStatus: 'REVIEW',
          followUpStage: 'MANUAL_REVIEW',
        },
      });
      
      await prisma.leadAutomationEvent.create({
        data: {
          prospectId,
          eventType: 'REVIEW_FLAGGED',
          fromStage: currentStage as any,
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
          fromStage: currentStage as any,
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
    let nextStage: string | null = null;
    let messageContent: string | null = null;
    let messageStage: 1 | 2 | 3 | 'LTFU' = 1;
    
    switch (currentStage) {
      case 'NO_MESSAGE_SENT':
        delayMs = 0; // Send immediately
        nextStage = 'MESSAGE_1_SENT';
        messageContent = prospect.adjustedMessage1;
        messageStage = 1;
        break;
        
      case 'MESSAGE_1_SENT':
        delayMs = STAGE_DELAYS.MESSAGE_1_SENT;
        nextStage = 'MESSAGE_2_SENT';
        messageContent = prospect.adjustedMessage2;
        messageStage = 2;
        break;
        
      case 'MESSAGE_2_SENT':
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
        fromStage: currentStage as any,
        toStage: nextStage as any,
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

#### Step 3.2: Create Message Sender Worker

**File:** `src/workers/message-sender.worker.ts`

```typescript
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
      // NOTE: In production, use service account token or internal auth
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
            // TODO: Add internal service auth token
          },
        }
      );
      
      if (!response.data.success) {
        throw new Error(response.data.error || 'Send failed');
      }
      
      console.log(`[Message Sender Worker] Message ${messageStage} sent successfully to: ${prospect.fullName}`);
      
      // Determine next stage
      let nextStage: string;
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
          followUpStage: nextStage as any,
          messageSequence: typeof messageStage === 'number' ? messageStage : prospect.messageSequence,
          lastMessageSentAt: new Date(),
          lastMessageAt: new Date(),
          messagesSentCount: { increment: 1 },
          totalMessageCount: { increment: 1 },
          failedAttempts: 0, // Reset on success
          lastFailureReason: null,
          leadStatus: nextLeadStatus as any,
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
          fromStage: prospect.followUpStage as any,
          toStage: nextStage as any,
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
          currentStage: nextStage as any,
          leadStatus: nextLeadStatus as any,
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
          fromStage: prospect.followUpStage as any,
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
    concurrency: 3,
    limiter: {
      max: 10, // Max 10 messages
      duration: 60000, // Per minute
    },
  }
);

messageSenderWorker.on('completed', (job) => {
  console.log(`[Message Sender Worker] Job ${job.id} completed:`, job.returnvalue);
});

messageSenderWorker.on('failed', async (job, err) => {
  console.error(`[Message Sender Worker] Job ${job?.id} failed after ${job?.attemptsMade} attempts:`, err.message);
  
  // If max attempts reached, flag for manual review
  if (job && job.attemptsMade >= 3) {
    const data = job.data as SendMessageJobData;
    await prisma.prospect.update({
      where: { id: data.prospectId },
      data: {
        reviewRequired: true,
        followUpStage: 'MANUAL_REVIEW',
      },
    });
    console.log(`[Message Sender Worker] Flagged prospect for manual review after max retries: ${data.prospectId}`);
  }
});

console.log('✅ Message Sender Worker started');
```

#### Step 3.3: Create Status Transition Worker

**File:** `src/workers/status-transition.worker.ts`

```typescript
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
        eventType: event as any,
        fromStatus,
        toStatus,
        fromStage: fromStage as any,
        toStage: toStage as any,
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

#### Step 3.4: Update Worker Index

**File:** `src/workers/index.ts`

```typescript
/**
 * Workers Registry
 * Start all BullMQ workers
 */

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

### **PHASE 4: LTFU Logic Service**

#### Step 4.1: Create LTFU Calculator Service

**File:** `src/services/ltfu-calculator.service.ts`

```typescript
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
```

---

### **PHASE 5: Automation Monitor Cron**

#### Step 5.1: Create Automation Monitor Cron

**File:** `src/crons/automation-monitor.cron.ts`

```typescript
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

#### Step 5.2: Update Cron Index

**File:** `src/crons/index.ts`

```typescript
// ... existing imports ...
import { startAutomationMonitorCron } from './automation-monitor.cron.js';

export function startAllCronJobs() {
  console.log('🕐 Starting all cron jobs...');

  // ... existing crons ...
  
  // NEW: Automation Monitor (lightweight recovery only)
  startAutomationMonitorCron();
  
  console.log('✅ All cron jobs started');
}

export { 
  // ... existing exports ...
  startAutomationMonitorCron,
};
```

---

### **PHASE 6: Backend APIs**

#### Step 6.1: Create Prospect Automation Controller

**File:** `src/modules/prospects/prospect-automation.controller.ts`

```typescript
import { Request, Response } from 'express';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../db/prisma/client.js';
import { enqueueFollowUpSchedule } from '../../queues/follow-up-scheduler.queue.js';
import { enqueueSendMessage } from '../../queues/message-sender.queue.js';
import { enqueueStatusTransition } from '../../queues/status-transition.queue.js';
import { messageSenderQueue } from '../../queues/message-sender.queue.js';
import { LTFUCalculatorService } from '../../services/ltfu-calculator.service.js';

/**
 * GET /api/v1/prospects/:prospectId/automation-status
 * Get automation status for a prospect
 */
export async function getAutomationStatus(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const { prospectId } = req.params;
    
    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    
    const prospect = await prisma.prospect.findFirst({
      where: { id: prospectId, tenantId },
      include: {
        linkedInAccount: true,
        automationEvents: {
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
      },
    });
    
    if (!prospect) {
      return res.status(404).json({ success: false, error: 'Prospect not found' });
    }
    
    // Get scheduled job info
    let scheduledJob = null;
    if (prospect.scheduledJobId) {
      try {
        const job = await messageSenderQueue.getJob(prospect.scheduledJobId);
        if (job) {
          const state = await job.getState();
          scheduledJob = {
            jobId: prospect.scheduledJobId,
            scheduledFor: prospect.nextFollowUpAt?.toISOString(),
            jobStatus: state,
            attemptsRemaining: job.opts.attempts - (job.attemptsMade || 0),
          };
        }
      } catch (e) {
        // Job doesn't exist
      }
    }
    
    // Build message timeline
    const messageTimeline = [];
    if (prospect.sentFirstMessage && prospect.firstMessageSentAt) {
      messageTimeline.push({
        sequence: 1,
        status: 'SENT',
        sentAt: prospect.firstMessageSentAt.toISOString(),
        message: prospect.adjustedMessage1?.substring(0, 100) + '...',
        wasSuccessful: true,
      });
    }
    if (prospect.sentSecondMessage && prospect.secondMessageSentAt) {
      messageTimeline.push({
        sequence: 2,
        status: 'SENT',
        sentAt: prospect.secondMessageSentAt.toISOString(),
        message: prospect.adjustedMessage2?.substring(0, 100) + '...',
        wasSuccessful: true,
      });
    }
    if (prospect.sentThirdMessage && prospect.thirdMessageSentAt) {
      messageTimeline.push({
        sequence: 3,
        status: 'SENT',
        sentAt: prospect.thirdMessageSentAt.toISOString(),
        message: prospect.adjustedMessage3?.substring(0, 100) + '...',
        wasSuccessful: true,
      });
    }
    if (prospect.nextFollowUpAt && !prospect.sentThirdMessage) {
      const nextSequence = prospect.messageSequence + 1;
      messageTimeline.push({
        sequence: nextSequence,
        status: 'SCHEDULED',
        scheduledFor: prospect.nextFollowUpAt.toISOString(),
        message: nextSequence === 2 ? prospect.adjustedMessage2?.substring(0, 100) + '...' :
                 nextSequence === 3 ? prospect.adjustedMessage3?.substring(0, 100) + '...' :
                 'LTFU message',
        wasSuccessful: null,
      });
    }
    
    // Calculate LTFU info
    const ltfuInfo = {
      isInLTFU: prospect.followUpStage === 'LTFU_ACTIVE',
      ltfuInterval: LTFUCalculatorService.calculateLTFU(prospect.leadStatus as any).delayMs 
        ? `${LTFUCalculatorService.calculateLTFU(prospect.leadStatus as any).delayMs / (24 * 60 * 60 * 1000)} days`
        : null,
      recommendedAction: LTFUCalculatorService.getRecommendedAction(prospect.leadStatus as any),
    };
    
    res.json({
      success: true,
      data: {
        prospectId: prospect.id,
        fullName: prospect.fullName,
        company: prospect.company,
        status: prospect.status,
        automationState: {
          isActive: !prospect.pausedAutomation && !prospect.reviewRequired,
          isPaused: prospect.pausedAutomation,
          needsReview: prospect.reviewRequired,
          followUpStage: prospect.followUpStage,
          messageSequence: prospect.messageSequence,
          leadStatus: prospect.leadStatus,
          leadStatusLabel: prospect.leadStatus,
          nextFollowUpAt: prospect.nextFollowUpAt?.toISOString(),
          lastMessageSentAt: prospect.lastMessageSentAt?.toISOString(),
          failedAttempts: prospect.failedAttempts,
          lastFailureReason: prospect.lastFailureReason,
        },
        messageTimeline,
        scheduledJob,
        ltfuInfo,
        recentEvents: prospect.automationEvents.map(e => ({
          id: e.id,
          eventType: e.eventType,
          timestamp: e.createdAt.toISOString(),
          success: e.success,
          details: e.eventData ? JSON.stringify(e.eventData) : null,
        })),
      },
    });
  } catch (error: any) {
    console.error('[getAutomationStatus] Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

/**
 * POST /api/v1/prospects/:prospectId/automation/pause
 * Pause automation for a prospect
 */
export async function pauseAutomation(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const userId = (req as AuthRequest).user?.id;
    const { prospectId } = req.params;
    const { reason } = req.body;
    
    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    
    const prospect = await prisma.prospect.findFirst({
      where: { id: prospectId, tenantId },
    });
    
    if (!prospect) {
      return res.status(404).json({ success: false, error: 'Prospect not found' });
    }
    
    // Cancel scheduled job if exists
    let cancelledJobId = null;
    if (prospect.scheduledJobId) {
      try {
        const job = await messageSenderQueue.getJob(prospect.scheduledJobId);
        if (job) {
          await job.remove();
          cancelledJobId = prospect.scheduledJobId;
        }
      } catch (e) {
        // Job doesn't exist
      }
    }
    
    // Update prospect
    await prisma.prospect.update({
      where: { id: prospectId },
      data: {
        pausedAutomation: true,
        automationPausedAt: new Date(),
        automationPausedBy: userId || 'MANUAL',
        scheduledJobId: null,
      },
    });
    
    // Enqueue status transition
    await enqueueStatusTransition({
      prospectId,
      tenantId,
      event: 'AUTOMATION_PAUSED',
      triggeredBy: userId || 'MANUAL',
      metadata: { reason },
    });
    
    res.json({
      success: true,
      message: `Automation paused for ${prospect.fullName}`,
      data: {
        prospectId,
        pausedAutomation: true,
        automationPausedAt: new Date().toISOString(),
        automationPausedBy: userId,
        cancelledJobId,
      },
    });
  } catch (error: any) {
    console.error('[pauseAutomation] Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

/**
 * POST /api/v1/prospects/:prospectId/automation/resume
 * Resume automation for a prospect
 */
export async function resumeAutomation(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const userId = (req as AuthRequest).user?.id;
    const { prospectId } = req.params;
    
    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    
    const prospect = await prisma.prospect.findFirst({
      where: { id: prospectId, tenantId },
    });
    
    if (!prospect) {
      return res.status(404).json({ success: false, error: 'Prospect not found' });
    }
    
    // Update prospect
    await prisma.prospect.update({
      where: { id: prospectId },
      data: {
        pausedAutomation: false,
        automationPausedAt: null,
        automationPausedBy: null,
      },
    });
    
    // Re-enqueue follow-up schedule
    const newJobId = await enqueueFollowUpSchedule({
      prospectId,
      tenantId,
      currentStage: prospect.followUpStage as any,
      leadStatus: prospect.leadStatus as any,
      triggeredBy: userId || 'MANUAL',
    });
    
    // Enqueue status transition
    await enqueueStatusTransition({
      prospectId,
      tenantId,
      event: 'AUTOMATION_RESUMED',
      triggeredBy: userId || 'MANUAL',
    });
    
    res.json({
      success: true,
      message: `Automation resumed for ${prospect.fullName}`,
      data: {
        prospectId,
        pausedAutomation: false,
        nextFollowUpAt: prospect.nextFollowUpAt?.toISOString(),
        newJobId,
      },
    });
  } catch (error: any) {
    console.error('[resumeAutomation] Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

/**
 * POST /api/v1/prospects/:prospectId/automation/force-send
 * Force send a message immediately
 */
export async function forceSendMessage(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const userId = (req as AuthRequest).user?.id;
    const { prospectId } = req.params;
    const { messageStage } = req.body;
    
    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    
    const prospect = await prisma.prospect.findFirst({
      where: { id: prospectId, tenantId },
    });
    
    if (!prospect) {
      return res.status(404).json({ success: false, error: 'Prospect not found' });
    }
    
    // Get message content
    let messageContent: string | null = null;
    if (messageStage === 1) {
      messageContent = prospect.adjustedMessage1;
    } else if (messageStage === 2) {
      messageContent = prospect.adjustedMessage2;
    } else if (messageStage === 3) {
      messageContent = prospect.adjustedMessage3;
    } else if (messageStage === 'LTFU') {
      messageContent = prospect.adjustedMessage3 || `Hi ${prospect.firstName || prospect.fullName}, just following up!`;
    }
    
    if (!messageContent) {
      return res.status(400).json({ success: false, error: 'No message content found for this stage' });
    }
    
    // Enqueue send-message job with 0 delay
    const jobId = await enqueueSendMessage(
      {
        prospectId,
        tenantId,
        messageStage: messageStage as any,
        messageContent,
        profileUrl: prospect.linkedInUrl,
        scheduledFor: new Date().toISOString(),
        triggeredBy: userId || 'MANUAL',
      },
      0 // Immediate
    );
    
    res.json({
      success: true,
      message: `Message ${messageStage} queued for immediate send to ${prospect.fullName}`,
      data: {
        prospectId,
        messageStage,
        jobId,
        sentAt: new Date().toISOString(),
      },
    });
  } catch (error: any) {
    console.error('[forceSendMessage] Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

/**
 * PUT /api/v1/prospects/:prospectId/lead-status
 * Change lead status
 */
export async function changeLeadStatus(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const userId = (req as AuthRequest).user?.id;
    const { prospectId } = req.params;
    const { leadStatus } = req.body;
    
    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    
    const validStatuses = ['HOT_LEAD', 'QUALIFIED', 'LTFU', 'REVIEW', 'DISQUALIFIED', 'UNQUALIFIED'];
    if (!validStatuses.includes(leadStatus)) {
      return res.status(400).json({ success: false, error: `Invalid leadStatus. Must be one of: ${validStatuses.join(', ')}` });
    }
    
    const prospect = await prisma.prospect.findFirst({
      where: { id: prospectId, tenantId },
    });
    
    if (!prospect) {
      return res.status(404).json({ success: false, error: 'Prospect not found' });
    }
    
    const oldStatus = prospect.leadStatus;
    
    // Update prospect
    await prisma.prospect.update({
      where: { id: prospectId },
      data: {
        leadStatus: leadStatus as any,
        leadStatusUpdatedAt: new Date(),
        leadStatusUpdatedBy: userId || 'MANUAL',
      },
    });
    
    // Calculate LTFU info
    const ltfuCalc = LTFUCalculatorService.calculateLTFU(leadStatus as any);
    
    // Cancel old scheduled job
    if (prospect.scheduledJobId) {
      try {
        const job = await messageSenderQueue.getJob(prospect.scheduledJobId);
        if (job) await job.remove();
      } catch (e) {
        // Ignore
      }
    }
    
    // Re-enqueue if status allows auto-send
    let newJobId = null;
    if (ltfuCalc.canAutoSend && !prospect.pausedAutomation && !prospect.hasReplied) {
      newJobId = await enqueueFollowUpSchedule({
        prospectId,
        tenantId,
        currentStage: prospect.followUpStage as any,
        leadStatus: leadStatus as any,
        triggeredBy: userId || 'MANUAL',
      });
    }
    
    // Enqueue status transition
    await enqueueStatusTransition({
      prospectId,
      tenantId,
      event: 'STATUS_CHANGED',
      fromStatus: oldStatus,
      toStatus: leadStatus,
      triggeredBy: userId || 'MANUAL',
    });
    
    res.json({
      success: true,
      message: `Lead status updated to ${leadStatus}`,
      data: {
        prospectId,
        leadStatus,
        leadStatusUpdatedAt: new Date().toISOString(),
        leadStatusUpdatedBy: userId,
        ltfuInfo: {
          nextFollowUpAt: ltfuCalc.nextFollowUpAt.toISOString(),
          ltfuInterval: ltfuCalc.delayMs ? `${ltfuCalc.delayMs / (24 * 60 * 60 * 1000)} days` : null,
          recommendedAction: LTFUCalculatorService.getRecommendedAction(leadStatus as any),
        },
        newJobId,
      },
    });
  } catch (error: any) {
    console.error('[changeLeadStatus] Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

/**
 * POST /api/v1/prospects/:prospectId/automation/reschedule
 * Reschedule follow-up
 */
export async function rescheduleFollowUp(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const userId = (req as AuthRequest).user?.id;
    const { prospectId } = req.params;
    const { nextFollowUpAt } = req.body;
    
    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    
    const prospect = await prisma.prospect.findFirst({
      where: { id: prospectId, tenantId },
    });
    
    if (!prospect) {
      return res.status(404).json({ success: false, error: 'Prospect not found' });
    }
    
    const newDate = new Date(nextFollowUpAt);
    if (isNaN(newDate.getTime())) {
      return res.status(400).json({ success: false, error: 'Invalid nextFollowUpAt date format' });
    }
    
    const delayMs = newDate.getTime() - Date.now();
    if (delayMs < 0) {
      return res.status(400).json({ success: false, error: 'nextFollowUpAt must be in the future' });
    }
    
    // Cancel old job
    const oldJobId = prospect.scheduledJobId;
    if (oldJobId) {
      try {
        const job = await messageSenderQueue.getJob(oldJobId);
        if (job) await job.remove();
      } catch (e) {
        // Ignore
      }
    }
    
    // Determine message stage and content
    const nextSequence = prospect.messageSequence + 1;
    let messageContent: string | null = null;
    let messageStage: 1 | 2 | 3 | 'LTFU' = 1;
    
    if (nextSequence === 1) {
      messageContent = prospect.adjustedMessage1;
      messageStage = 1;
    } else if (nextSequence === 2) {
      messageContent = prospect.adjustedMessage2;
      messageStage = 2;
    } else if (nextSequence === 3) {
      messageContent = prospect.adjustedMessage3;
      messageStage = 3;
    } else {
      messageContent = prospect.adjustedMessage3 || `Hi ${prospect.firstName || prospect.fullName}, just following up!`;
      messageStage = 'LTFU';
    }
    
    if (!messageContent) {
      return res.status(400).json({ success: false, error: 'No message content available for next sequence' });
    }
    
    // Enqueue new job
    const newJobId = await enqueueSendMessage(
      {
        prospectId,
        tenantId,
        messageStage,
        messageContent,
        profileUrl: prospect.linkedInUrl,
        scheduledFor: newDate.toISOString(),
        triggeredBy: userId || 'MANUAL',
      },
      delayMs
    );
    
    // Update prospect
    await prisma.prospect.update({
      where: { id: prospectId },
      data: {
        nextFollowUpAt: newDate,
        scheduledJobId: newJobId,
      },
    });
    
    // Log event
    await prisma.leadAutomationEvent.create({
      data: {
        prospectId,
        eventType: 'MANUAL_RESCHEDULE',
        triggeredBy: userId || 'MANUAL',
        scheduledFor: newDate,
        nextFollowUpAt: newDate,
        jobId: newJobId,
        success: true,
        eventData: {
          oldJobId,
          newJobId,
          oldDate: prospect.nextFollowUpAt?.toISOString(),
          newDate: newDate.toISOString(),
        },
      },
    });
    
    res.json({
      success: true,
      message: `Follow-up rescheduled for ${newDate.toISOString()}`,
      data: {
        prospectId,
        nextFollowUpAt: newDate.toISOString(),
        oldJobId,
        newJobId,
      },
    });
  } catch (error: any) {
    console.error('[rescheduleFollowUp] Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

/**
 * POST /api/v1/prospects/:prospectId/automation/approve-review
 * Approve review and resume automation
 */
export async function approveReview(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const userId = (req as AuthRequest).user?.id;
    const { prospectId } = req.params;
    const { leadStatus, resumeAutomation = true } = req.body;
    
    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    
    const validStatuses = ['HOT_LEAD', 'QUALIFIED', 'LTFU', 'DISQUALIFIED'];
    if (!validStatuses.includes(leadStatus)) {
      return res.status(400).json({ success: false, error: `Invalid leadStatus. Must be one of: ${validStatuses.join(', ')}` });
    }
    
    const prospect = await prisma.prospect.findFirst({
      where: { id: prospectId, tenantId },
    });
    
    if (!prospect) {
      return res.status(404).json({ success: false, error: 'Prospect not found' });
    }
    
    // Update prospect
    const updateData: any = {
      reviewRequired: false,
      leadStatus: leadStatus as any,
      leadStatusUpdatedAt: new Date(),
      leadStatusUpdatedBy: userId || 'MANUAL',
    };
    
    let newJobId = null;
    if (resumeAutomation && leadStatus !== 'DISQUALIFIED') {
      updateData.pausedAutomation = false;
      updateData.automationPausedAt = null;
      updateData.automationPausedBy = null;
      
      // Re-enqueue follow-up
      newJobId = await enqueueFollowUpSchedule({
        prospectId,
        tenantId,
        currentStage: prospect.followUpStage as any,
        leadStatus: leadStatus as any,
        triggeredBy: userId || 'MANUAL',
      });
    }
    
    await prisma.prospect.update({
      where: { id: prospectId },
      data: updateData,
    });
    
    // Enqueue status transition
    await enqueueStatusTransition({
      prospectId,
      tenantId,
      event: 'AUTOMATION_RESUMED',
      fromStatus: 'REVIEW',
      toStatus: leadStatus,
      triggeredBy: userId || 'MANUAL',
    });
    
    res.json({
      success: true,
      message: `Review approved, automation ${resumeAutomation ? 'resumed' : 'kept paused'} with ${leadStatus} status`,
      data: {
        prospectId,
        leadStatus,
        reviewRequired: false,
        followUpStage: prospect.followUpStage,
        nextFollowUpAt: prospect.nextFollowUpAt?.toISOString(),
        newJobId,
      },
    });
  } catch (error: any) {
    console.error('[approveReview] Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

/**
 * GET /api/v1/prospects/automation/stats
 * Get bulk automation statistics
 */
export async function getAutomationStats(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    
    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    
    // Get counts by stage
    const [totalLeads, activeAutomation, pausedAutomation, needsReview, disqualified] = await Promise.all([
      prisma.prospect.count({ where: { tenantId } }),
      prisma.prospect.count({
        where: {
          tenantId,
          pausedAutomation: false,
          reviewRequired: false,
          hasReplied: false,
          followUpStage: { notIn: ['REPLIED', 'DISQUALIFIED', 'MANUAL_REVIEW'] },
        },
      }),
      prisma.prospect.count({
        where: { tenantId, pausedAutomation: true },
      }),
      prisma.prospect.count({
        where: { tenantId, reviewRequired: true },
      }),
      prisma.prospect.count({
        where: { tenantId, followUpStage: 'DISQUALIFIED' },
      }),
    ]);
    
    // Get counts by stage
    const byStage = await Promise.all([
      prisma.prospect.count({ where: { tenantId, followUpStage: 'NO_MESSAGE_SENT' } }),
      prisma.prospect.count({ where: { tenantId, followUpStage: 'MESSAGE_1_SENT' } }),
      prisma.prospect.count({ where: { tenantId, followUpStage: 'MESSAGE_2_SENT' } }),
      prisma.prospect.count({ where: { tenantId, followUpStage: 'MESSAGE_3_SENT' } }),
      prisma.prospect.count({ where: { tenantId, followUpStage: 'LTFU_ACTIVE' } }),
      prisma.prospect.count({ where: { tenantId, followUpStage: 'REPLIED' } }),
      prisma.prospect.count({ where: { tenantId, followUpStage: 'MANUAL_REVIEW' } }),
      prisma.prospect.count({ where: { tenantId, followUpStage: 'DISQUALIFIED' } }),
    ]);
    
    // Get counts by lead status
    const byLeadStatus = await Promise.all([
      prisma.prospect.count({ where: { tenantId, leadStatus: 'HOT_LEAD' } }),
      prisma.prospect.count({ where: { tenantId, leadStatus: 'QUALIFIED' } }),
      prisma.prospect.count({ where: { tenantId, leadStatus: 'LTFU' } }),
      prisma.prospect.count({ where: { tenantId, leadStatus: 'REVIEW' } }),
      prisma.prospect.count({ where: { tenantId, leadStatus: 'UNQUALIFIED' } }),
      prisma.prospect.count({ where: { tenantId, leadStatus: 'DISQUALIFIED' } }),
    ]);
    
    // Get upcoming follow-ups
    const now = new Date();
    const next24h = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const next7d = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const next30d = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    
    const [next24Hours, next7Days, next30Days] = await Promise.all([
      prisma.prospect.count({
        where: {
          tenantId,
          nextFollowUpAt: { gte: now, lte: next24h },
          pausedAutomation: false,
          hasReplied: false,
        },
      }),
      prisma.prospect.count({
        where: {
          tenantId,
          nextFollowUpAt: { gte: now, lte: next7d },
          pausedAutomation: false,
          hasReplied: false,
        },
      }),
      prisma.prospect.count({
        where: {
          tenantId,
          nextFollowUpAt: { gte: now, lte: next30d },
          pausedAutomation: false,
          hasReplied: false,
        },
      }),
    ]);
    
    // Get queue health
    const [waiting, active, delayed, failed, completed] = await Promise.all([
      messageSenderQueue.getWaitingCount(),
      messageSenderQueue.getActiveCount(),
      messageSenderQueue.getDelayedCount(),
      messageSenderQueue.getFailedCount(),
      messageSenderQueue.getCompletedCount(),
    ]);
    
    res.json({
      success: true,
      data: {
        totalLeads,
        activeAutomation,
        pausedAutomation,
        needsReview,
        disqualified,
        byStage: {
          NO_MESSAGE_SENT: byStage[0],
          MESSAGE_1_SENT: byStage[1],
          MESSAGE_2_SENT: byStage[2],
          MESSAGE_3_SENT: byStage[3],
          LTFU_ACTIVE: byStage[4],
          REPLIED: byStage[5],
          MANUAL_REVIEW: byStage[6],
          DISQUALIFIED: byStage[7],
        },
        byLeadStatus: {
          HOT_LEAD: byLeadStatus[0],
          QUALIFIED: byLeadStatus[1],
          LTFU: byLeadStatus[2],
          REVIEW: byLeadStatus[3],
          UNQUALIFIED: byLeadStatus[4],
          DISQUALIFIED: byLeadStatus[5],
        },
        upcomingFollowUps: {
          next24Hours,
          next7Days,
          next30Days,
        },
        queueHealth: {
          totalJobs: waiting + active + delayed,
          waitingJobs: waiting,
          activeJobs: active,
          delayedJobs: delayed,
          failedJobs: failed,
          completedToday: completed,
        },
      },
    });
  } catch (error: any) {
    console.error('[getAutomationStats] Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}
```

#### Step 6.2: Create Routes

**File:** `src/routes/v1/prospect-automation.routes.ts`

```typescript
import { Router } from 'express';
import { authMiddleware } from '../../middlewares/auth.middleware.js';
import * as automationController from '../../modules/prospects/prospect-automation.controller.js';

const router = Router();

router.use(authMiddleware());

// Automation status
router.get('/:prospectId/automation-status', automationController.getAutomationStatus);

// Automation control
router.post('/:prospectId/automation/pause', automationController.pauseAutomation);
router.post('/:prospectId/automation/resume', automationController.resumeAutomation);
router.post('/:prospectId/automation/force-send', automationController.forceSendMessage);
router.post('/:prospectId/automation/reschedule', automationController.rescheduleFollowUp);
router.post('/:prospectId/automation/approve-review', automationController.approveReview);

// Lead status
router.put('/:prospectId/lead-status', automationController.changeLeadStatus);

// Bulk stats
router.get('/automation/stats', automationController.getAutomationStats);

export default router;
```

#### Step 6.3: Register Routes

**File:** `src/routes/v1/index.ts`

```typescript
// ... existing imports ...
import prospectAutomationRoutes from './prospect-automation.routes.js';

// ... existing routes ...
router.use('/prospects', prospectAutomationRoutes); // Add this line
```

---

### **PHASE 7: Integration & Testing**

#### Step 7.1: Update Environment Variables

**File:** `.env`

```bash
# Add these
API_BASE_URL=http://localhost:8000
AUTOMATION_ENABLED=true
AUTOMATION_DRY_RUN=false
```

#### Step 7.2: Test End-to-End Flow

1. **Create test prospect** with messages generated
2. **Trigger automation** via API or manually enqueue
3. **Verify** message sends via `send-browser` API
4. **Check** prospect status updates
5. **Verify** next follow-up scheduled
6. **Test** manual actions (pause/resume/force-send)

---

### **PHASE 8: Frontend UI** (Separate Task)

This is a frontend implementation task. The backend APIs are ready. Frontend needs to:
1. Build lead detail page with automation status
2. Build automation dashboard
3. Build review queue
4. Integrate with 8 backend endpoints

---

## 🚀 Quick Start Implementation

### Day 1: Database
```bash
# 1. Update schema.prisma (copy from Phase 1)
# 2. Generate Prisma client
npm run prisma:generate

# 3. Create migration
npx prisma migrate dev --name add_automation_lifecycle

# 4. Run data migration
npx tsx scripts/migrate-prospect-automation-fields.ts
```

### Day 2: Queues
```bash
# Create 3 queue files (copy from Phase 2)
# Update src/queues/index.ts
```

### Day 3-4: Workers
```bash
# Create 3 worker files (copy from Phase 3)
# Update src/workers/index.ts
```

### Day 5: Services & Cron
```bash
# Create LTFU calculator (Phase 4)
# Create automation monitor cron (Phase 5)
# Update src/crons/index.ts
```

### Day 6-7: APIs
```bash
# Create prospect-automation.controller.ts (Phase 6)
# Create routes
# Test endpoints
```

### Day 8: Testing
```bash
# Test end-to-end flow
# Fix any issues
```

---

## ✅ Verification Checklist

After each phase, verify:

- [ ] **Phase 1**: Database migration runs, fields exist, data migrated
- [ ] **Phase 2**: Queues created, can add jobs, idempotency works
- [ ] **Phase 3**: Workers start, process jobs, update database
- [ ] **Phase 4**: LTFU calculator returns correct delays
- [ ] **Phase 5**: Cron runs, catches stuck jobs
- [ ] **Phase 6**: All 8 API endpoints work, return correct data
- [ ] **Phase 7**: End-to-end flow works (Message 1→2→3→LTFU)

---

## 📝 Notes

1. **Internal API Auth**: The `message-sender.worker.ts` calls `send-browser` API. You may need to add internal service authentication or make it bypass auth for localhost.

2. **Gradual Migration**: Keep old cron-based system running initially. Deploy queue-based system alongside it, test for a week, then disable old cron.

3. **Error Handling**: All workers have retry logic. Failed jobs after 3 attempts are flagged for manual review.

4. **Monitoring**: Use Bull Board (see QUICK_START_GUIDE.md) to monitor queue health.

---

**Ready to start?** Begin with Phase 1: Database Schema Extensions! 🚀
