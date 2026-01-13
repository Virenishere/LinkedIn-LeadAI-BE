# LinkedIn Automation Lifecycle - Implementation Checklist

**Quick reference for developers implementing the automation system**

---

## 📋 Phase-by-Phase Checklist

### ✅ Phase 1: Database Schema (Week 1)

**Files to Modify:**
- [ ] `src/db/prisma/schema.prisma`

**Tasks:**
1. [ ] Add new fields to `Prospect` model:
   - [ ] `pausedAutomation`, `reviewRequired`, `automationPausedAt`, `automationPausedBy`
   - [ ] `followUpStage`, `messageSequence`
   - [ ] `lastMessageSentAt`, `nextFollowUpAt`, `scheduledJobId`
   - [ ] `failedAttempts`, `lastFailureReason`
   - [ ] `leadStatus`, `leadStatusUpdatedAt`, `leadStatusUpdatedBy`

2. [ ] Create new table `LeadAutomationEvent`:
   - [ ] All required fields (id, prospectId, eventType, eventData, etc.)
   - [ ] Foreign key to Prospect
   - [ ] All indexes

3. [ ] Create new enums:
   - [ ] `FollowUpStage` (8 values)
   - [ ] `LeadStatus` (6 values)
   - [ ] `AutomationEventType` (15 values)

4. [ ] Add indexes to Prospect:
   - [ ] `@@index([pausedAutomation])`
   - [ ] `@@index([reviewRequired])`
   - [ ] `@@index([followUpStage])`
   - [ ] `@@index([nextFollowUpAt])`
   - [ ] `@@index([leadStatus])`

5. [ ] Run commands:
   ```bash
   npm run prisma:generate
   npx prisma migrate dev --name add_automation_lifecycle
   ```

6. [ ] Test migration on staging database

7. [ ] Create data backfill script (migrate existing prospects)

**Verification:**
- [ ] Prisma client regenerated without errors
- [ ] Migration file created in `src/db/prisma/migrations/`
- [ ] Test database has all new fields and tables
- [ ] Existing prospects have default values

---

### ✅ Phase 2: Queue Infrastructure (Week 1-2)

**Files to Create:**
- [ ] `src/queues/follow-up-scheduler.queue.ts`
- [ ] `src/queues/status-transition.queue.ts`
- [ ] `src/types/queue.types.ts`

**Files to Modify:**
- [ ] `src/queues/message.queue.ts` (rename/update to message-sender)
- [ ] `src/queues/index.ts` (export new queues)

**Tasks:**
1. [ ] Create Follow-Up Scheduler Queue:
   - [ ] Queue name: `follow-up-scheduler`
   - [ ] Job type: `schedule-follow-up`
   - [ ] Job data interface: `ScheduleFollowUpJobData`
   - [ ] Function: `enqueueFollowUpSchedule(data)`
   - [ ] Default options (3 attempts, exponential backoff)

2. [ ] Create Message Sender Queue:
   - [ ] Queue name: `message-sender`
   - [ ] Job type: `send-message`
   - [ ] Job data interface: `SendMessageJobData`
   - [ ] Function: `enqueueSendMessage(data, delayMs)`
   - [ ] Idempotency: Check for duplicate jobs before adding
   - [ ] Default options (3 attempts, 1 min backoff)

3. [ ] Create Status Transition Queue:
   - [ ] Queue name: `status-transition`
   - [ ] Job type: `transition-status`
   - [ ] Job data interface: `StatusTransitionJobData`
   - [ ] Function: `enqueueStatusTransition(data)`
   - [ ] Default options (5 attempts, exponential backoff)

4. [ ] Update queue index:
   ```typescript
   export { followUpSchedulerQueue } from './follow-up-scheduler.queue.js';
   export { messageSenderQueue } from './message-sender.queue.js';
   export { statusTransitionQueue } from './status-transition.queue.js';
   ```

**Verification:**
- [ ] Redis connection works
- [ ] Can add jobs to each queue
- [ ] Job IDs are unique (idempotency check works)
- [ ] Jobs have correct default options (attempts, backoff)

---

### ✅ Phase 3: Workers (Week 2-3)

**Files to Create:**
- [ ] `src/workers/follow-up-scheduler.worker.ts`
- [ ] `src/workers/message-sender.worker.ts`
- [ ] `src/workers/status-transition.worker.ts`

**Files to Modify:**
- [ ] `src/workers/index.ts` (import and export new workers)

**Tasks:**

#### 3A: Follow-Up Scheduler Worker
- [ ] Create worker consuming `follow-up-scheduler` queue
- [ ] Implement job processor:
  - [ ] Fetch prospect from database
  - [ ] Check if automation paused → return PAUSED
  - [ ] Check if review required → update to MANUAL_REVIEW
  - [ ] Check if prospect replied → update to REPLIED
  - [ ] Check if disqualified → update to DISQUALIFIED
  - [ ] Calculate delay based on current stage (0/3/4 days or LTFU)
  - [ ] Determine next stage and message content
  - [ ] Enqueue send-message job with calculated delay
  - [ ] Update prospect with scheduledJobId and nextFollowUpAt
  - [ ] Log MESSAGE_SCHEDULED event
- [ ] Add event handlers (completed, failed, error)
- [ ] Set concurrency: 5

#### 3B: Message Sender Worker
- [ ] Create worker consuming `message-sender` queue
- [ ] Implement job processor:
  - [ ] Fetch prospect from database
  - [ ] Double-check automation not paused
  - [ ] Double-check prospect hasn't replied
  - [ ] Call `POST /api/v1/messages/send-browser` (axios)
  - [ ] On success:
    - [ ] Update prospect (followUpStage, lastMessageSentAt, sent flags)
    - [ ] Log MESSAGE_SENT event
    - [ ] Enqueue follow-up-schedule job for next message
  - [ ] On failure:
    - [ ] Increment failedAttempts
    - [ ] Log MESSAGE_FAILED event
    - [ ] Re-throw error (for BullMQ retry)
- [ ] Add rate limiter: `{ max: 10, duration: 60000 }` (10/min)
- [ ] Set concurrency: 3
- [ ] Add special handling for max retries (flag for review)

#### 3C: Status Transition Worker
- [ ] Create worker consuming `status-transition` queue
- [ ] Implement job processor:
  - [ ] Fetch prospect from database
  - [ ] Build update data based on event type
  - [ ] Handle specific events:
    - [ ] AUTOMATION_PAUSED → set pausedAutomation = true
    - [ ] AUTOMATION_RESUMED → set pausedAutomation = false
    - [ ] REVIEW_FLAGGED → set reviewRequired = true
    - [ ] REPLIED → set hasReplied = true, followUpStage = REPLIED
    - [ ] DISQUALIFIED → set status = DQ, followUpStage = DISQUALIFIED
  - [ ] Update prospect in database
  - [ ] Log event to LeadAutomationEvent
- [ ] Set concurrency: 10

#### 3D: Update Worker Index
- [ ] Import new workers
- [ ] Export new workers
- [ ] Add to graceful shutdown handlers (SIGTERM, SIGINT)

**Verification:**
- [ ] All workers start without errors
- [ ] Workers process jobs successfully
- [ ] Failed jobs retry with backoff
- [ ] Events logged to LeadAutomationEvent table
- [ ] Graceful shutdown works (Ctrl+C)

---

### ✅ Phase 4: LTFU Logic (Week 3)

**Files to Create:**
- [ ] `src/services/ltfu-calculator.service.ts`

**Tasks:**
1. [ ] Create `LTFUCalculatorService` class
2. [ ] Implement `calculateLTFU(leadStatus)`:
   - [ ] HOT_LEAD → 1 day, canAutoSend: true
   - [ ] QUALIFIED → 2 days, canAutoSend: true
   - [ ] LTFU → 35 days, canAutoSend: true
   - [ ] REVIEW → canAutoSend: false
   - [ ] UNQUALIFIED → canAutoSend: false
   - [ ] DISQUALIFIED → canAutoSend: false
3. [ ] Implement `shouldTransitionToLTFU(prospect)`
4. [ ] Implement `getRecommendedAction(leadStatus)`
5. [ ] Integrate into follow-up-scheduler worker

**Verification:**
- [ ] Unit tests pass for all lead statuses
- [ ] LTFU delays match spec (1/2/35 days)
- [ ] REVIEW and UNQUALIFIED don't auto-send
- [ ] Integration test: Message 3 → LTFU flow works

---

### ✅ Phase 5: Cron Monitor (Week 4)

**Files to Create:**
- [ ] `src/crons/automation-monitor.cron.ts`

**Files to Modify:**
- [ ] `src/crons/index.ts` (import and start monitor cron)

**Tasks:**
1. [ ] Create automation monitor cron (every 15 min)
2. [ ] Implement three checks:
   - [ ] **Overdue follow-ups**: nextFollowUpAt passed, no scheduledJobId
     - [ ] Find prospects matching criteria
     - [ ] Re-enqueue follow-up-schedule job
     - [ ] Log STUCK_JOB_RECOVERED event
   - [ ] **Stuck jobs**: scheduledJobId exists but job not in queue
     - [ ] Check if job exists in BullMQ
     - [ ] If missing/completed/failed, re-enqueue
     - [ ] Log STUCK_JOB_RECOVERED event
   - [ ] **High failure count**: failedAttempts >= 3, not flagged
     - [ ] Flag for manual review
     - [ ] Update followUpStage to MANUAL_REVIEW
     - [ ] Log REVIEW_FLAGGED event
3. [ ] Add to cron registry in `index.ts`

**Verification:**
- [ ] Cron runs every 15 minutes
- [ ] Catches overdue follow-ups and re-enqueues
- [ ] Catches stuck jobs and re-enqueues
- [ ] Flags high-failure prospects for review
- [ ] Logs all recovery actions

---

### ✅ Phase 6: Backend APIs (Week 4-5)

**Files to Create:**
- [ ] `src/modules/prospects/automation.controller.ts`
- [ ] `src/modules/prospects/automation-events.controller.ts`
- [ ] `src/services/automation.service.ts` (optional helper)
- [ ] `src/validators/automation.validator.ts`
- [ ] `src/middlewares/automation-auth.middleware.ts`

**Files to Modify:**
- [ ] `src/routes/v1/prospects.routes.ts` (add automation routes)

**Tasks:**

#### 6A: Automation Controller (8 Endpoints)

1. [ ] **GET** `/api/v1/prospects/:prospectId/automation-status`
   - [ ] Fetch prospect with automation fields
   - [ ] Calculate message timeline
   - [ ] Get scheduled job info from BullMQ
   - [ ] Calculate LTFU info
   - [ ] Get recent events (last 10)
   - [ ] Return formatted response

2. [ ] **POST** `/api/v1/prospects/:prospectId/automation/pause`
   - [ ] Validate request (optional reason)
   - [ ] Set pausedAutomation = true
   - [ ] Cancel scheduled job if exists
   - [ ] Log AUTOMATION_PAUSED event
   - [ ] Return success

3. [ ] **POST** `/api/v1/prospects/:prospectId/automation/resume`
   - [ ] Set pausedAutomation = false
   - [ ] Recalculate nextFollowUpAt
   - [ ] Enqueue follow-up-schedule job
   - [ ] Log AUTOMATION_RESUMED event
   - [ ] Return success

4. [ ] **POST** `/api/v1/prospects/:prospectId/automation/force-send`
   - [ ] Validate messageStage (1, 2, 3, or 'LTFU')
   - [ ] Get message content
   - [ ] Enqueue send-message job with 0 delay
   - [ ] Log MANUAL_SEND event
   - [ ] Return success

5. [ ] **PUT** `/api/v1/prospects/:prospectId/lead-status`
   - [ ] Validate leadStatus (HOT_LEAD, QUALIFIED, etc.)
   - [ ] Update prospect leadStatus
   - [ ] Calculate LTFU info for new status
   - [ ] Enqueue status-transition job
   - [ ] Log STATUS_CHANGED event
   - [ ] Return success with LTFU info

6. [ ] **POST** `/api/v1/prospects/:prospectId/automation/reschedule`
   - [ ] Validate nextFollowUpAt (ISO date)
   - [ ] Cancel old scheduled job
   - [ ] Update prospect nextFollowUpAt
   - [ ] Enqueue follow-up-schedule job with new date
   - [ ] Log MANUAL_RESCHEDULE event
   - [ ] Return success

7. [ ] **POST** `/api/v1/prospects/:prospectId/automation/approve-review`
   - [ ] Validate leadStatus (not REVIEW)
   - [ ] Validate resumeAutomation flag
   - [ ] Update prospect (leadStatus, reviewRequired = false)
   - [ ] Enqueue follow-up-schedule if resuming
   - [ ] Log AUTOMATION_RESUMED event
   - [ ] Return success

8. [ ] **GET** `/api/v1/prospects/automation/stats`
   - [ ] Count prospects by stage (NO_MESSAGE_SENT, etc.)
   - [ ] Count prospects by leadStatus (HOT_LEAD, etc.)
   - [ ] Count upcoming follow-ups (next 24h, 7d, 30d)
   - [ ] Get queue health (waiting, active, failed jobs)
   - [ ] Return formatted stats

#### 6B: Automation Events Controller
- [ ] **GET** `/api/v1/prospects/:prospectId/events`
  - [ ] Fetch LeadAutomationEvent for prospect
  - [ ] Paginate (limit, offset)
  - [ ] Return formatted events

#### 6C: Validators
- [ ] Create Zod schemas for each endpoint
- [ ] Add validation middleware to routes

#### 6D: Authorization Middleware
- [ ] Check prospect belongs to user's tenant
- [ ] Return 404 if not found or access denied

#### 6E: Route Registration
- [ ] Add all 8 automation routes to prospects router
- [ ] Apply auth middleware
- [ ] Apply validation middleware

**Verification:**
- [ ] All 8 endpoints work via Postman/curl
- [ ] Authorization checks work (tenant isolation)
- [ ] Validation rejects invalid inputs
- [ ] Actions trigger correct queue jobs
- [ ] Events logged correctly

---

### ✅ Phase 7: Frontend UI (Week 5-6)

**This is frontend work - coordinate with frontend team**

**Components Needed:**
- [ ] Lead Detail Page
  - [ ] Automation Status Card
  - [ ] Message Timeline
  - [ ] Activity Log
  - [ ] Action Buttons (Pause, Resume, Force Send, etc.)
- [ ] Automation Dashboard
  - [ ] Stats Overview
  - [ ] Leads Table with Automation Status
  - [ ] Filters (Stage, Status, Next Action)
- [ ] Review Queue
  - [ ] Leads Needing Review
  - [ ] Approve/Reject Actions
  - [ ] AI Recommendations

**API Integration:**
- [ ] Integrate all 8 automation endpoints
- [ ] Real-time updates (polling or WebSocket)
- [ ] Error handling and user feedback

---

### ✅ Phase 8: Testing & QA (Week 6-7)

**Test Files to Create:**
- [ ] `tests/unit/ltfu-calculator.test.ts`
- [ ] `tests/unit/queue-idempotency.test.ts`
- [ ] `tests/integration/message-flow.test.ts`
- [ ] `tests/integration/scheduler-worker.test.ts`
- [ ] `tests/integration/sender-worker.test.ts`
- [ ] `tests/e2e/automation-lifecycle.test.ts`
- [ ] `tests/e2e/manual-overrides.test.ts`

**Tasks:**
1. [ ] Install test dependencies (Jest, Supertest, Nock)
2. [ ] Configure Jest (`jest.config.js`)
3. [ ] Write unit tests for LTFU logic
4. [ ] Write unit tests for queue idempotency
5. [ ] Write integration tests for workers
6. [ ] Write E2E test for full lifecycle (Message 1→2→3→LTFU)
7. [ ] Write E2E test for manual overrides (pause/resume/force-send)
8. [ ] Run all tests: `npm test`
9. [ ] Achieve >80% code coverage

**Manual QA:**
- [ ] Test on staging environment
- [ ] Test all 8 API endpoints
- [ ] Test automation pausing/resuming
- [ ] Test force send
- [ ] Test lead status changes
- [ ] Test review queue workflow
- [ ] Test recovery scenarios (stuck jobs)
- [ ] Load test (1000+ concurrent leads)

---

### ✅ Phase 9: Deployment (Week 7)

**Pre-Deployment:**
- [ ] Redis provisioned (Upstash, Render, or local)
- [ ] Environment variables set (see `.env.example`)
- [ ] Database migration tested on staging
- [ ] All tests pass
- [ ] Code reviewed and approved

**Deployment Steps:**
1. [ ] Deploy to staging
   ```bash
   # On staging server
   git pull
   npm install
   npm run prisma:migrate:deploy
   npm run build
   npm start
   ```

2. [ ] Verify staging:
   - [ ] Workers start without errors
   - [ ] Cron jobs running
   - [ ] Queue health endpoint accessible
   - [ ] Can pause/resume automation via UI

3. [ ] Monitor staging for 3 days:
   - [ ] Check logs for errors
   - [ ] Verify messages being sent
   - [ ] Check queue metrics
   - [ ] Test manual actions

4. [ ] Deploy to production (gradual rollout):
   - [ ] Start with 10% of leads (use feature flag)
   - [ ] Monitor for 24 hours
   - [ ] Increase to 50%
   - [ ] Monitor for 24 hours
   - [ ] Increase to 100%

5. [ ] Post-deployment verification:
   - [ ] Check queue health
   - [ ] Verify messages sending
   - [ ] Check automation events table
   - [ ] Test manual actions in UI

**Rollback Plan:**
- [ ] Document rollback steps
- [ ] Test rollback procedure on staging
- [ ] Keep old cron-based code as fallback (disabled)

---

### ✅ Phase 10: Documentation (Week 8)

**Documents to Create:**
- [ ] `docs/user-guide.md` - How to use automation dashboard
- [ ] `docs/admin-guide.md` - Monitoring and troubleshooting
- [ ] `docs/api.md` - API documentation with examples
- [ ] `docs/architecture.md` - System architecture diagrams

**Tasks:**
1. [ ] Write user guide:
   - [ ] How to view automation status
   - [ ] How to pause/resume leads
   - [ ] How to change lead status
   - [ ] Understanding LTFU rules
   - [ ] Using the review queue

2. [ ] Write admin guide:
   - [ ] Monitoring queue health
   - [ ] Troubleshooting stuck jobs
   - [ ] Interpreting automation events
   - [ ] Emergency procedures (pause all, drain queues)

3. [ ] Write API documentation:
   - [ ] All 8 endpoints with examples
   - [ ] Request/response schemas
   - [ ] Error codes
   - [ ] Authentication

4. [ ] Create architecture diagrams:
   - [ ] Queue flow diagram
   - [ ] State machine diagram
   - [ ] API interaction diagram

5. [ ] Record demo videos (optional):
   - [ ] Dashboard walkthrough
   - [ ] Manual actions demo
   - [ ] Review queue demo

---

## 🚦 Progress Tracking

### Current Status
- [ ] Phase 1: Database Schema - **NOT STARTED**
- [ ] Phase 2: Queue Infrastructure - **NOT STARTED**
- [ ] Phase 3: Workers - **NOT STARTED**
- [ ] Phase 4: LTFU Logic - **NOT STARTED**
- [ ] Phase 5: Cron Monitor - **NOT STARTED**
- [ ] Phase 6: Backend APIs - **NOT STARTED**
- [ ] Phase 7: Frontend UI - **NOT STARTED**
- [ ] Phase 8: Testing & QA - **NOT STARTED**
- [ ] Phase 9: Deployment - **NOT STARTED**
- [ ] Phase 10: Documentation - **NOT STARTED**

### Blockers
- [ ] None currently

### Notes
- Start date: _____________
- Expected completion: _____________
- Team members: _____________

---

## 📞 Support

- Main documentation: `LINKEDIN_AUTOMATION_LIFECYCLE_PLAN.md`
- Additional requirements: `ADDITIONAL_REQUIREMENTS.md`
- Questions: Contact team lead or create GitHub issue

---

**Ready to start?** Begin with Phase 1! ✅
