# Additional Requirements & Missing Components

## Analysis Summary
After reviewing your existing backend, here are the **additional things you need** to implement the LinkedIn Automation Lifecycle plan:

---

## 1. ✅ What You Already Have (No Work Needed)

### Infrastructure
- ✅ **BullMQ** installed and configured (`bullmq@5.65.1`)
- ✅ **Redis** connection setup (`src/config/redis.ts`)
- ✅ **Prisma** with PostgreSQL
- ✅ **node-cron** installed (`node-cron@4.2.1`)
- ✅ **Message sending API** (`POST /api/v1/messages/send-browser`)
- ✅ **Worker registry** (`src/workers/index.ts`)
- ✅ **Queue infrastructure** (`src/queues/`)

### Services & APIs
- ✅ LinkedIn integration via Unipile (`src/modules/linkedin/linkedin.service.ts`)
- ✅ Browser automation with Playwright
- ✅ AI message generation (`welcome-message-generator.service.ts`)
- ✅ Daily usage tracking (`DailyAccountUsage` table)
- ✅ Webhook system for LinkedIn events

### Database
- ✅ `Prospect` model with basic messaging fields
- ✅ `ProspectStatus` enum (includes `HOT_LEAD`, `QUALIFICATION`, `LTFU`, `REVIEW`, `DQ`)
- ✅ Message tracking fields (`sentFirstMessage`, `sentSecondMessage`, `sentThirdMessage`)
- ✅ `nextFollowUpDate` field (will rename to `nextFollowUpAt`)

---

## 2. ❌ What You Need to Add

### A. Database Schema Changes

#### Required Prisma Schema Additions

```prisma
// Add to Prospect model:
model Prospect {
  // ... existing fields ...

  // NEW: Automation Control
  pausedAutomation    Boolean   @default(false)
  reviewRequired      Boolean   @default(false)
  automationPausedAt  DateTime?
  automationPausedBy  String?
  
  // NEW: Follow-Up Stage Tracking
  followUpStage       FollowUpStage @default(NO_MESSAGE_SENT)
  messageSequence     Int           @default(0)
  
  // NEW: Scheduling & Retry
  lastMessageSentAt   DateTime?
  nextFollowUpAt      DateTime?  // Rename from nextFollowUpDate
  scheduledJobId      String?
  failedAttempts      Int       @default(0)
  lastFailureReason   String?   @db.Text
  
  // NEW: LTFU Classification
  leadStatus          LeadStatus @default(UNQUALIFIED)
  leadStatusUpdatedAt DateTime?
  leadStatusUpdatedBy String?
  
  // NEW: Relations
  automationEvents    LeadAutomationEvent[]
  
  // NEW: Indexes
  @@index([pausedAutomation])
  @@index([reviewRequired])
  @@index([followUpStage])
  @@index([nextFollowUpAt])
  @@index([leadStatus])
}

// NEW: Audit Log Table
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

// NEW: Enums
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

**Migration File:**
```bash
# Create migration
npx prisma migrate dev --name add_automation_lifecycle

# File will be created at:
# src/db/prisma/migrations/YYYYMMDDHHMMSS_add_automation_lifecycle/migration.sql
```

**Migration SQL Preview:**
See `LINKEDIN_AUTOMATION_LIFECYCLE_PLAN.md` Section 3.B for full SQL

---

### B. New Queue Files

#### 1. Follow-Up Scheduler Queue
**File:** `src/queues/follow-up-scheduler.queue.ts` (NEW)
- Queue name: `follow-up-scheduler`
- Job type: `schedule-follow-up`
- Purpose: Calculate next follow-up date and enqueue send job

#### 2. Status Transition Queue
**File:** `src/queues/status-transition.queue.ts` (NEW)
- Queue name: `status-transition`
- Job type: `transition-status`
- Purpose: Update prospect status/stage after events

#### 3. Update Message Queue
**File:** `src/queues/message.queue.ts` (EXISTS - NEEDS UPDATE)
- Current: Basic queue setup
- Need: Rename to `message-sender` queue, add job types

---

### C. New Worker Files

#### 1. Follow-Up Scheduler Worker
**File:** `src/workers/follow-up-scheduler.worker.ts` (NEW)
- Consumes: `follow-up-scheduler` queue
- Logic: Calculate delay, enqueue send-message job
- See Section 4.C.1 in plan

#### 2. Message Sender Worker
**File:** `src/workers/message-sender.worker.ts` (NEW)
- Consumes: `message-sender` queue
- Logic: Call `POST /api/v1/messages/send-browser` API
- See Section 4.C.2 in plan

#### 3. Status Transition Worker
**File:** `src/workers/status-transition.worker.ts` (NEW)
- Consumes: `status-transition` queue
- Logic: Update prospect status/stage
- See Section 4.C.3 in plan

**Update:** `src/workers/index.ts`
- Import and export new workers
- Add graceful shutdown handlers

---

### D. New Service Files

#### 1. LTFU Calculator Service
**File:** `src/services/ltfu-calculator.service.ts` (NEW)
```typescript
export class LTFUCalculatorService {
  static calculateLTFU(leadStatus: LeadStatus): LTFUCalculation
  static shouldTransitionToLTFU(prospect): boolean
  static getRecommendedAction(leadStatus: LeadStatus): string
}
```
See Section 6.A in plan for full implementation

#### 2. Automation Service (optional but recommended)
**File:** `src/services/automation.service.ts` (NEW)
- Helper functions for pause/resume/force-send
- Wraps queue operations for cleaner controller code

---

### E. New Controller Files

#### 1. Prospect Automation Controller
**File:** `src/modules/prospects/automation.controller.ts` (NEW)

**8 Required Endpoints:**
1. `GET /api/v1/prospects/:prospectId/automation-status` - Get automation state
2. `POST /api/v1/prospects/:prospectId/automation/pause` - Pause automation
3. `POST /api/v1/prospects/:prospectId/automation/resume` - Resume automation
4. `POST /api/v1/prospects/:prospectId/automation/force-send` - Force send now
5. `PUT /api/v1/prospects/:prospectId/lead-status` - Change lead status
6. `POST /api/v1/prospects/:prospectId/automation/reschedule` - Reschedule follow-up
7. `POST /api/v1/prospects/:prospectId/automation/approve-review` - Approve review
8. `GET /api/v1/prospects/automation/stats` - Get bulk stats

See Section 8.A in plan for full API contracts

#### 2. Automation Events Controller
**File:** `src/modules/prospects/automation-events.controller.ts` (NEW)
- `GET /api/v1/prospects/:prospectId/events` - Get event history
- `GET /api/v1/automation/events` - Get all events (admin)

---

### F. New Route Files

#### Update Existing Routes
**File:** `src/routes/v1/prospects.routes.ts` (UPDATE)
```typescript
import * as automationController from '../../modules/prospects/automation.controller.js';

// Add new automation routes
router.get('/:prospectId/automation-status', automationController.getAutomationStatus);
router.post('/:prospectId/automation/pause', automationController.pauseAutomation);
router.post('/:prospectId/automation/resume', automationController.resumeAutomation);
// ... etc
```

---

### G. New Cron File

#### Automation Monitor Cron
**File:** `src/crons/automation-monitor.cron.ts` (NEW)
- Schedule: Every 15 minutes (`*/15 * * * *`)
- Purpose: Catch overdue/stuck jobs, re-enqueue safely
- See Section 7.B in plan

**Update:** `src/crons/index.ts`
```typescript
import { startAutomationMonitorCron } from './automation-monitor.cron.js';

export function startAllCronJobs() {
  // ... existing crons ...
  startAutomationMonitorCron(); // NEW
}
```

---

### H. Environment Variables

**File:** `.env` (ADD THESE)
```bash
# Automation System
API_BASE_URL=http://localhost:8000  # For workers to call internal APIs
AUTOMATION_ENABLED=true              # Feature flag
AUTOMATION_DRY_RUN=false            # Test mode (no actual sends)

# Queue Configuration
REDIS_URL=redis://localhost:6379    # Already exists
QUEUE_CONCURRENCY_SCHEDULER=5       # Scheduler worker concurrency
QUEUE_CONCURRENCY_SENDER=3          # Sender worker concurrency
QUEUE_CONCURRENCY_TRANSITION=10     # Transition worker concurrency

# Rate Limiting
MESSAGE_RATE_LIMIT_MAX=10           # Max messages per duration
MESSAGE_RATE_LIMIT_DURATION=60000   # Duration in ms (1 minute)

# Monitoring
QUEUE_HEALTH_CHECK_INTERVAL=300000  # 5 minutes
ALERT_WEBHOOK_URL=                  # Slack/Discord webhook for alerts
```

---

### I. Type Definitions

#### Update Existing Types
**File:** `src/types/prisma.d.ts` (UPDATE)
```typescript
// Add new enum types
export type FollowUpStage = 
  | 'NO_MESSAGE_SENT'
  | 'MESSAGE_1_SENT'
  | 'MESSAGE_2_SENT'
  | 'MESSAGE_3_SENT'
  | 'LTFU_ACTIVE'
  | 'REPLIED'
  | 'DISQUALIFIED'
  | 'MANUAL_REVIEW';

export type LeadStatus =
  | 'UNQUALIFIED'
  | 'HOT_LEAD'
  | 'QUALIFIED'
  | 'LTFU'
  | 'REVIEW'
  | 'DISQUALIFIED';

export type AutomationEventType =
  | 'MESSAGE_SCHEDULED'
  | 'MESSAGE_SENT'
  | 'MESSAGE_FAILED'
  // ... etc (see enum above)
```

#### New Queue Type Files
**File:** `src/types/queue.types.ts` (NEW)
```typescript
export interface ScheduleFollowUpJobData { /* ... */ }
export interface SendMessageJobData { /* ... */ }
export interface StatusTransitionJobData { /* ... */ }
```

---

### J. Validation Schemas

#### Automation Validation
**File:** `src/validators/automation.validator.ts` (NEW)
```typescript
import { z } from 'zod';

export const pauseAutomationSchema = z.object({
  reason: z.string().optional(),
});

export const forceS endSchema = z.object({
  messageStage: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal('LTFU'),
  ]),
});

export const changeLeadStatusSchema = z.object({
  leadStatus: z.enum([
    'HOT_LEAD',
    'QUALIFIED',
    'LTFU',
    'REVIEW',
    'DISQUALIFIED',
  ]),
});

export const rescheduleSchema = z.object({
  nextFollowUpAt: z.string().datetime(),
});

export const approveReviewSchema = z.object({
  leadStatus: z.enum(['HOT_LEAD', 'QUALIFIED', 'LTFU', 'DISQUALIFIED']),
  resumeAutomation: z.boolean().default(true),
});
```

---

### K. Monitoring & Health Checks

#### Queue Health Service
**File:** `src/services/queue-health.service.ts` (NEW)
```typescript
export class QueueHealthService {
  /**
   * Get health status of all queues
   */
  static async getQueueHealth() {
    const queues = [
      followUpSchedulerQueue,
      messageSenderQueue,
      statusTransitionQueue,
    ];
    
    const health = await Promise.all(
      queues.map(async (queue) => {
        const counts = await queue.getJobCounts();
        const isPaused = await queue.isPaused();
        
        return {
          name: queue.name,
          ...counts,
          isPaused,
          health: counts.failed > 100 ? 'unhealthy' : 'healthy',
        };
      })
    );
    
    return health;
  }
  
  /**
   * Drain all queues (emergency stop)
   */
  static async drainAllQueues() { /* ... */ }
  
  /**
   * Pause all queues
   */
  static async pauseAllQueues() { /* ... */ }
}
```

#### Health Check Endpoint
**File:** `src/routes/health.routes.ts` (UPDATE or CREATE)
```typescript
router.get('/health/queues', async (req, res) => {
  const health = await QueueHealthService.getQueueHealth();
  res.json({ success: true, data: health });
});
```

---

### L. Deprecation Plan

#### Old Cron to Remove (After Testing)
**File:** `src/crons/process-message-sending.ts` (DEPRECATE)
- Current: Directly sends messages via Prisma queries
- New: Queue-based system
- **Action:** Keep disabled during migration, delete after 2 weeks in production

**Steps:**
1. Add feature flag: `LEGACY_CRON_ENABLED=false`
2. Deploy queue-based system
3. Monitor for 2 weeks
4. If stable, delete old cron file

---

## 3. Infrastructure Requirements

### A. Redis Setup

#### Option 1: Local Development (Docker)
```bash
docker run -d \
  --name redis-server \
  -p 6379:6379 \
  redis:7-alpine \
  redis-server --appendonly yes

# Verify
docker ps | grep redis-server
```

#### Option 2: Production (Upstash - Free Tier)
1. Sign up: https://upstash.com
2. Create Redis database
3. Copy connection URL
4. Set `REDIS_URL` env var

#### Option 3: Render Redis
1. Dashboard → New → Redis
2. Copy Internal Redis URL
3. Set `REDIS_URL` env var

### B. BullMQ UI (Optional but Recommended)

**Install Bull Board:**
```bash
npm install @bull-board/express @bull-board/api
```

**Setup:**
```typescript
// src/config/bull-board.ts
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { followUpSchedulerQueue, messageSenderQueue, statusTransitionQueue } from '../queues/index.js';

const serverAdapter = new ExpressAdapter();
serverAdapter.setBasePath('/admin/queues');

createBullBoard({
  queues: [
    new BullMQAdapter(followUpSchedulerQueue),
    new BullMQAdapter(messageSenderQueue),
    new BullMQAdapter(statusTransitionQueue),
  ],
  serverAdapter,
});

export { serverAdapter };
```

**Mount in Express:**
```typescript
// src/index.ts
import { serverAdapter } from './config/bull-board.js';

app.use('/admin/queues', serverAdapter.getRouter());
```

**Access:** `http://localhost:8000/admin/queues`

---

## 4. Testing Requirements

### A. New Test Files Needed

1. **Unit Tests**
   - `tests/unit/ltfu-calculator.test.ts` (NEW)
   - `tests/unit/queue-idempotency.test.ts` (NEW)
   - `tests/unit/automation.service.test.ts` (NEW)

2. **Integration Tests**
   - `tests/integration/message-flow.test.ts` (NEW)
   - `tests/integration/scheduler-worker.test.ts` (NEW)
   - `tests/integration/sender-worker.test.ts` (NEW)

3. **E2E Tests**
   - `tests/e2e/automation-lifecycle.test.ts` (NEW)
   - `tests/e2e/manual-overrides.test.ts` (NEW)

### B. Test Dependencies

```bash
npm install --save-dev \
  @types/jest \
  jest \
  ts-jest \
  supertest \
  @types/supertest \
  nock  # Mock HTTP requests
```

**Jest Config:**
```javascript
// jest.config.js
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  setupFilesAfterEnv: ['<rootDir>/tests/setup.ts'],
  testMatch: ['**/*.test.ts'],
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.d.ts',
    '!src/generated/**',
  ],
};
```

---

## 5. Documentation Requirements

### A. User Documentation

1. **User Guide** (`docs/user-guide.md`)
   - How to use automation dashboard
   - How to pause/resume leads
   - How to change lead status
   - Understanding LTFU rules

2. **Admin Guide** (`docs/admin-guide.md`)
   - Queue monitoring
   - Troubleshooting stuck jobs
   - Interpreting automation events
   - Emergency procedures (pause all, drain queues)

### B. Developer Documentation

1. **Architecture Diagram** (`docs/architecture.md`)
   - Queue flow diagram
   - State machine diagram
   - API interaction diagram

2. **API Documentation** (`docs/api.md`)
   - All 8 automation endpoints
   - Request/response examples
   - Error codes

---

## 6. Security & Authorization

### A. New Middleware Needed

**File:** `src/middlewares/automation-auth.middleware.ts` (NEW)
```typescript
/**
 * Ensure user has permission to modify automation for this prospect
 */
export async function automationAuthMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
  const { prospectId } = req.params;
  const tenantId = req.user?.tenantId;
  
  // Check prospect belongs to tenant
  const prospect = await prisma.prospect.findFirst({
    where: { id: prospectId, tenantId },
  });
  
  if (!prospect) {
    return res.status(404).json({
      success: false,
      error: 'Prospect not found or access denied',
    });
  }
  
  next();
}
```

### B. Rate Limiting

**Update:** `src/middlewares/rateLimit.middleware.ts`
```typescript
// Add automation-specific rate limiter
export const automationActionLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 20, // 20 actions per minute
  message: 'Too many automation actions, please try again later',
});
```

---

## 7. Monitoring & Alerting

### A. Metrics to Track

1. **Queue Metrics**
   - Jobs waiting/delayed/active/failed
   - Average processing time
   - Failure rate

2. **Automation Metrics**
   - Messages sent per hour/day
   - Success rate
   - Leads in each stage
   - LTFU distribution

3. **Health Metrics**
   - Redis connection status
   - Worker uptime
   - API response times

### B. Alerting Setup

**Slack Webhook Integration:**
```typescript
// src/services/alert.service.ts
export async function sendAlert(message: string, severity: 'info' | 'warning' | 'error') {
  if (!process.env.ALERT_WEBHOOK_URL) return;
  
  await axios.post(process.env.ALERT_WEBHOOK_URL, {
    text: `[${severity.toUpperCase()}] ${message}`,
  });
}

// Usage in workers
messageSenderWorker.on('failed', async (job, err) => {
  if (job.attemptsMade >= 3) {
    await sendAlert(
      `Message sender job ${job.id} failed after 3 attempts: ${err.message}`,
      'error'
    );
  }
});
```

---

## 8. Deployment Checklist

### Pre-Deployment Tasks

- [ ] **Database Migration**
  - [ ] Test migration on staging database
  - [ ] Verify no data loss
  - [ ] Backfill existing prospects with new fields

- [ ] **Redis Setup**
  - [ ] Provision Redis instance (Upstash/Render)
  - [ ] Test connection from backend
  - [ ] Set REDIS_URL env var

- [ ] **Environment Variables**
  - [ ] Add all new env vars (see Section H)
  - [ ] Set API_BASE_URL correctly
  - [ ] Enable automation with feature flag

- [ ] **Code Review**
  - [ ] Review all queue implementations
  - [ ] Review worker implementations
  - [ ] Review API endpoints

- [ ] **Testing**
  - [ ] Run all unit tests
  - [ ] Run integration tests
  - [ ] Manual QA on staging

### Deployment Steps

1. **Deploy Database Changes**
   ```bash
   npm run prisma:migrate:deploy
   ```

2. **Deploy Backend Code**
   ```bash
   npm run build
   npm start
   ```

3. **Verify Workers Started**
   - Check logs for worker startup messages
   - Verify Redis connection

4. **Enable Cron Jobs**
   - Monitor automation-monitor cron

5. **Gradual Rollout**
   - Start with 10% of leads (use feature flag)
   - Monitor for 24 hours
   - Increase to 50%, then 100%

### Post-Deployment

- [ ] Monitor queue health for 7 days
- [ ] Check for stuck jobs
- [ ] Verify messages being sent
- [ ] Review automation events in database
- [ ] Delete old cron after 2 weeks of stability

---

## 9. Rollback Plan

### If Critical Issues Arise:

1. **Immediate Actions**
   ```typescript
   // Pause all automation
   await prisma.prospect.updateMany({
     data: { pausedAutomation: true }
   });
   
   // Stop all workers (SIGTERM)
   // Stop cron jobs
   ```

2. **Queue Cleanup**
   ```typescript
   // Drain queues
   await followUpSchedulerQueue.drain();
   await messageSenderQueue.drain();
   await statusTransitionQueue.drain();
   ```

3. **Revert Code**
   - Roll back to previous deployment
   - Re-enable old cron-based system (if needed)

4. **Database Rollback** (if necessary)
   ```bash
   # Only if migration caused data issues
   npm run prisma:migrate:rollback
   ```

---

## 10. Summary Checklist

### Must-Have Files (Create These)

- [ ] `src/queues/follow-up-scheduler.queue.ts`
- [ ] `src/queues/status-transition.queue.ts`
- [ ] `src/workers/follow-up-scheduler.worker.ts`
- [ ] `src/workers/message-sender.worker.ts`
- [ ] `src/workers/status-transition.worker.ts`
- [ ] `src/services/ltfu-calculator.service.ts`
- [ ] `src/services/automation.service.ts`
- [ ] `src/services/queue-health.service.ts`
- [ ] `src/modules/prospects/automation.controller.ts`
- [ ] `src/modules/prospects/automation-events.controller.ts`
- [ ] `src/crons/automation-monitor.cron.ts`
- [ ] `src/validators/automation.validator.ts`
- [ ] `src/types/queue.types.ts`
- [ ] `src/middlewares/automation-auth.middleware.ts`

### Must-Update Files

- [ ] `src/db/prisma/schema.prisma` (add fields, enums, LeadAutomationEvent table)
- [ ] `src/workers/index.ts` (import new workers)
- [ ] `src/crons/index.ts` (add automation monitor)
- [ ] `src/routes/v1/prospects.routes.ts` (add automation routes)
- [ ] `.env` (add new env vars)
- [ ] `package.json` (add test dependencies if needed)

### Must-Run Commands

```bash
# 1. Install dependencies (if adding Bull Board)
npm install @bull-board/express @bull-board/api

# 2. Generate Prisma client after schema changes
npm run prisma:generate

# 3. Create and run migration
npx prisma migrate dev --name add_automation_lifecycle

# 4. Start Redis (local dev)
docker start redis-server

# 5. Build and start backend
npm run build
npm start
```

---

## 11. Quick Start Guide

### For Developers Starting Implementation:

1. **Read the main plan first:**
   - Review `LINKEDIN_AUTOMATION_LIFECYCLE_PLAN.md`
   - Understand the queue architecture (Section 4)
   - Understand the message flow (Section 5)

2. **Start with Phase 1 (Database):**
   - Update `schema.prisma`
   - Run migration
   - Test migration on staging

3. **Implement Phase 2 (Queues):**
   - Create queue files
   - Test queue creation
   - Verify Redis connection

4. **Implement Phase 3 (Workers):**
   - Create worker files
   - Test worker job processing
   - Test retry logic

5. **Implement Phase 4 (LTFU Logic):**
   - Create LTFU calculator service
   - Test all LTFU scenarios

6. **Continue with remaining phases** as outlined in the main plan

---

## 12. Common Pitfalls to Avoid

### ❌ Don't Do This:

1. **Don't skip idempotency checks**
   - Always check for duplicate jobs before enqueueing
   - Use unique job IDs: `lead-send-${prospectId}-${stage}`

2. **Don't call send-browser directly from workers**
   - Always use HTTP request (axios)
   - This ensures audit trail and rate limiting work

3. **Don't forget to update prospect after message sent**
   - Always update `followUpStage`, `nextFollowUpAt`, etc.
   - Always log to `LeadAutomationEvent`

4. **Don't re-enqueue if automation is paused**
   - Always check `pausedAutomation` flag
   - Always check `hasReplied` flag

5. **Don't use `Date.now()` directly**
   - Use `new Date()` for consistency with Prisma
   - Always use ISO strings for queue job data

### ✅ Do This Instead:

1. **Always use idempotency:**
   ```typescript
   const existingJob = await queue.getJob(jobId);
   if (existingJob) await existingJob.remove();
   ```

2. **Always validate state before action:**
   ```typescript
   if (prospect.pausedAutomation) return { status: 'PAUSED' };
   if (prospect.hasReplied) return { status: 'STOPPED' };
   ```

3. **Always log events:**
   ```typescript
   await prisma.leadAutomationEvent.create({
     data: { prospectId, eventType: 'MESSAGE_SENT', /* ... */ }
   });
   ```

4. **Always handle errors gracefully:**
   ```typescript
   try {
     // Send message
   } catch (error) {
     // Log failure, increment failedAttempts
     throw error; // Re-throw for BullMQ retry
   }
   ```

---

## Next Steps

1. **Start with database migration** (Phase 1)
2. **Set up Redis** (local or cloud)
3. **Create queue files** (Phase 2)
4. **Implement workers one at a time** (Phase 3)
5. **Test thoroughly** before deploying to production

---

**Questions?** Review the main implementation plan for detailed code examples and architecture diagrams.

**Ready to start?** Begin with Phase 1: Database Schema Extensions! 🚀
