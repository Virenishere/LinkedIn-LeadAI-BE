# LinkedIn Automation Lifecycle - Visual Flow Diagrams

---

## 1. Complete Message Automation Flow

```
┌──────────────────────────────────────────────────────────────────────┐
│                         INITIAL STATE                                │
│  Prospect: status = READY_TO_SEND                                    │
│  Messages: adjustedMessage1/2/3 generated                           │
│  Stage: NO_MESSAGE_SENT                                             │
└──────────────────────────────────────────────────────────────────────┘
                                ↓
                    ┌───────────────────────┐
                    │   TRIGGER AUTOMATION  │
                    │   (Manual or Cron)    │
                    └───────────────────────┘
                                ↓
┌──────────────────────────────────────────────────────────────────────┐
│                         MESSAGE 1 FLOW                               │
├──────────────────────────────────────────────────────────────────────┤
│  1. Enqueue: follow-up-scheduler                                     │
│     → Calculate delay: 0ms (immediate)                               │
│     → Get message content: adjustedMessage1                          │
│                                                                       │
│  2. Enqueue: message-sender (delay: 0ms)                            │
│     → Job ID: lead-send-{prospectId}-1                              │
│                                                                       │
│  3. Worker: message-sender processes job                             │
│     → POST /api/v1/messages/send-browser                            │
│     → Check: pausedAutomation = false ✓                             │
│     → Check: hasReplied = false ✓                                   │
│     → Send message via Playwright                                    │
│                                                                       │
│  4. On Success:                                                      │
│     ✅ Update prospect:                                              │
│        - followUpStage = MESSAGE_1_SENT                             │
│        - sentFirstMessage = true                                     │
│        - firstMessageSentAt = now                                    │
│        - lastMessageSentAt = now                                     │
│        - nextFollowUpAt = now + 3 days                              │
│        - messagesSentCount++                                         │
│                                                                       │
│     ✅ Log event: MESSAGE_SENT                                       │
│     ✅ Enqueue: follow-up-scheduler (for Message 2)                 │
│                                                                       │
│  5. On Failure (retry 3x with backoff):                            │
│     ❌ Increment failedAttempts                                      │
│     ❌ Log event: MESSAGE_FAILED                                     │
│     ❌ After 3 attempts: Flag for MANUAL_REVIEW                     │
└──────────────────────────────────────────────────────────────────────┘
                                ↓
                        [Wait 3 days]
                                ↓
┌──────────────────────────────────────────────────────────────────────┐
│                         MESSAGE 2 FLOW                               │
├──────────────────────────────────────────────────────────────────────┤
│  1. Delayed job executes: message-sender                             │
│     → Job ID: lead-send-{prospectId}-2                              │
│     → Scheduled for: now + 3 days from Message 1                    │
│                                                                       │
│  2. Worker: message-sender processes job                             │
│     → Check: pausedAutomation = false ✓                             │
│     → Check: hasReplied = false ✓                                   │
│     → POST /api/v1/messages/send-browser                            │
│     → Message: adjustedMessage2                                      │
│                                                                       │
│  3. On Success:                                                      │
│     ✅ Update prospect:                                              │
│        - followUpStage = MESSAGE_2_SENT                             │
│        - sentSecondMessage = true                                    │
│        - secondMessageSentAt = now                                   │
│        - nextFollowUpAt = now + 4 days                              │
│                                                                       │
│     ✅ Log event: MESSAGE_SENT                                       │
│     ✅ Enqueue: follow-up-scheduler (for Message 3)                 │
└──────────────────────────────────────────────────────────────────────┘
                                ↓
                        [Wait 4 days]
                                ↓
┌──────────────────────────────────────────────────────────────────────┐
│                         MESSAGE 3 FLOW                               │
├──────────────────────────────────────────────────────────────────────┤
│  1. Delayed job executes: message-sender                             │
│     → Job ID: lead-send-{prospectId}-3                              │
│     → Scheduled for: now + 4 days from Message 2                    │
│                                                                       │
│  2. Worker: message-sender processes job                             │
│     → Check: pausedAutomation = false ✓                             │
│     → Check: hasReplied = false ✓                                   │
│     → POST /api/v1/messages/send-browser                            │
│     → Message: adjustedMessage3                                      │
│                                                                       │
│  3. On Success:                                                      │
│     ✅ Update prospect:                                              │
│        - followUpStage = MESSAGE_3_SENT                             │
│        - sentThirdMessage = true                                     │
│        - thirdMessageSentAt = now                                    │
│                                                                       │
│     ✅ Check leadStatus: Apply LTFU rules ↓                         │
│                                                                       │
│  4. LTFU Decision Tree:                                             │
│     ┌─────────────────────────────────────────────┐                │
│     │ IF leadStatus = UNQUALIFIED                 │                │
│     │   → Set reviewRequired = true               │                │
│     │   → Set followUpStage = MANUAL_REVIEW       │                │
│     │   → Log: REVIEW_FLAGGED                     │                │
│     │   → DO NOT enqueue follow-up                │                │
│     └─────────────────────────────────────────────┘                │
│                                                                       │
│     ┌─────────────────────────────────────────────┐                │
│     │ IF leadStatus = HOT_LEAD                    │                │
│     │   → nextFollowUpAt = now + 1 day           │                │
│     │   → Enqueue: follow-up-scheduler (LTFU)     │                │
│     └─────────────────────────────────────────────┘                │
│                                                                       │
│     ┌─────────────────────────────────────────────┐                │
│     │ IF leadStatus = QUALIFIED                   │                │
│     │   → nextFollowUpAt = now + 2 days          │                │
│     │   → Enqueue: follow-up-scheduler (LTFU)     │                │
│     └─────────────────────────────────────────────┘                │
│                                                                       │
│     ┌─────────────────────────────────────────────┐                │
│     │ IF leadStatus = LTFU                        │                │
│     │   → nextFollowUpAt = now + 35 days         │                │
│     │   → Enqueue: follow-up-scheduler (LTFU)     │                │
│     └─────────────────────────────────────────────┘                │
│                                                                       │
│     ┌─────────────────────────────────────────────┐                │
│     │ IF leadStatus = REVIEW                      │                │
│     │   → Set reviewRequired = true               │                │
│     │   → DO NOT enqueue follow-up                │                │
│     │   → Wait for manual approval                │                │
│     └─────────────────────────────────────────────┘                │
└──────────────────────────────────────────────────────────────────────┘
                                ↓
┌──────────────────────────────────────────────────────────────────────┐
│                         LTFU CYCLE                                   │
├──────────────────────────────────────────────────────────────────────┤
│  1. Delayed job executes: message-sender                             │
│     → Job ID: lead-send-{prospectId}-LTFU                           │
│     → Delay based on leadStatus (1/2/35 days)                       │
│                                                                       │
│  2. Worker: message-sender processes job                             │
│     → Message: adjustedMessage3 or new LTFU message                 │
│     → POST /api/v1/messages/send-browser                            │
│                                                                       │
│  3. On Success:                                                      │
│     ✅ Update: followUpStage = LTFU_ACTIVE                          │
│     ✅ Re-enqueue: Same LTFU interval (perpetual cycle)            │
│                                                                       │
│  4. LTFU continues until:                                           │
│     - Prospect replies (hasReplied = true)                          │
│     - User pauses automation (pausedAutomation = true)              │
│     - Lead status changed to REVIEW or DISQUALIFIED                 │
└──────────────────────────────────────────────────────────────────────┘
```

---

## 2. Auto-Stop Conditions

```
┌──────────────────────────────────────────────────────────────────────┐
│              CONDITIONS THAT STOP AUTOMATION                         │
├──────────────────────────────────────────────────────────────────────┤
│                                                                       │
│  1. PROSPECT REPLIED                                                 │
│     ├─ hasReplied = true (set by webhook)                          │
│     └─ followUpStage → REPLIED                                      │
│                                                                       │
│  2. USER PAUSED                                                      │
│     ├─ pausedAutomation = true                                      │
│     ├─ Cancel scheduled job                                         │
│     └─ Log: AUTOMATION_PAUSED                                       │
│                                                                       │
│  3. DISQUALIFIED                                                     │
│     ├─ leadStatus = DISQUALIFIED                                    │
│     └─ followUpStage → DISQUALIFIED                                 │
│                                                                       │
│  4. FLAGGED FOR REVIEW                                              │
│     ├─ reviewRequired = true                                        │
│     ├─ followUpStage → MANUAL_REVIEW                                │
│     └─ Wait for user approval                                       │
│                                                                       │
│  5. MAX RETRIES EXCEEDED                                            │
│     ├─ failedAttempts >= 3                                          │
│     ├─ reviewRequired = true                                        │
│     └─ Log: REVIEW_FLAGGED                                          │
│                                                                       │
└──────────────────────────────────────────────────────────────────────┘
```

---

## 3. Manual Override Flow

```
┌──────────────────────────────────────────────────────────────────────┐
│                      MANUAL ACTIONS BY USER                          │
└──────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│ 1. PAUSE AUTOMATION                                                 │
├─────────────────────────────────────────────────────────────────────┤
│  POST /api/v1/prospects/:id/automation/pause                        │
│                                                                      │
│  → Set pausedAutomation = true                                      │
│  → Set automationPausedAt = now                                     │
│  → Set automationPausedBy = userId                                  │
│  → Cancel scheduled job (remove from queue)                         │
│  → Enqueue: status-transition (event: AUTOMATION_PAUSED)           │
│  → Log: AUTOMATION_PAUSED event                                     │
└─────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│ 2. RESUME AUTOMATION                                                │
├─────────────────────────────────────────────────────────────────────┤
│  POST /api/v1/prospects/:id/automation/resume                       │
│                                                                      │
│  → Set pausedAutomation = false                                     │
│  → Recalculate nextFollowUpAt (based on current stage)             │
│  → Enqueue: follow-up-scheduler (immediate)                         │
│  → Enqueue: status-transition (event: AUTOMATION_RESUMED)          │
│  → Log: AUTOMATION_RESUMED event                                    │
└─────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│ 3. FORCE SEND MESSAGE                                               │
├─────────────────────────────────────────────────────────────────────┤
│  POST /api/v1/prospects/:id/automation/force-send                   │
│  Body: { messageStage: 1 | 2 | 3 | 'LTFU' }                        │
│                                                                      │
│  → Get message content (adjustedMessage1/2/3)                       │
│  → Enqueue: message-sender (delay: 0ms)                            │
│  → Log: MANUAL_SEND event                                           │
│  → Message sends immediately                                         │
│  → Normal automation flow continues after send                      │
└─────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│ 4. CHANGE LEAD STATUS                                               │
├─────────────────────────────────────────────────────────────────────┤
│  PUT /api/v1/prospects/:id/lead-status                              │
│  Body: { leadStatus: 'HOT_LEAD' | 'QUALIFIED' | 'LTFU' | ... }     │
│                                                                      │
│  → Update leadStatus                                                 │
│  → Update leadStatusUpdatedAt = now                                 │
│  → Update leadStatusUpdatedBy = userId                              │
│  → Recalculate LTFU interval based on new status                   │
│  → Cancel old scheduled job                                         │
│  → Enqueue: follow-up-scheduler (new LTFU interval)                │
│  → Enqueue: status-transition (event: STATUS_CHANGED)              │
│  → Log: STATUS_CHANGED event                                        │
└─────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│ 5. RESCHEDULE FOLLOW-UP                                             │
├─────────────────────────────────────────────────────────────────────┤
│  POST /api/v1/prospects/:id/automation/reschedule                   │
│  Body: { nextFollowUpAt: '2026-01-25T10:00:00Z' }                  │
│                                                                      │
│  → Cancel old scheduled job                                         │
│  → Update nextFollowUpAt = new date                                 │
│  → Calculate delay to new date                                      │
│  → Enqueue: follow-up-scheduler (with calculated delay)            │
│  → Log: MANUAL_RESCHEDULE event                                     │
└─────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│ 6. APPROVE REVIEW                                                   │
├─────────────────────────────────────────────────────────────────────┤
│  POST /api/v1/prospects/:id/automation/approve-review               │
│  Body: {                                                             │
│    leadStatus: 'QUALIFIED',                                         │
│    resumeAutomation: true                                           │
│  }                                                                   │
│                                                                      │
│  → Set reviewRequired = false                                       │
│  → Update leadStatus = QUALIFIED (or chosen status)                │
│  → Calculate LTFU interval (2 days for QUALIFIED)                  │
│  → Enqueue: follow-up-scheduler (if resuming)                      │
│  → Log: AUTOMATION_RESUMED event                                    │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 4. Cron Monitor Recovery Flow

```
┌──────────────────────────────────────────────────────────────────────┐
│             AUTOMATION MONITOR CRON (Every 15 minutes)               │
└──────────────────────────────────────────────────────────────────────┘
                                ↓
┌─────────────────────────────────────────────────────────────────────┐
│ CHECK 1: OVERDUE FOLLOW-UPS                                         │
├─────────────────────────────────────────────────────────────────────┤
│  Find prospects where:                                               │
│    - nextFollowUpAt < now (past due)                                │
│    - scheduledJobId = null (no job scheduled)                       │
│    - pausedAutomation = false                                       │
│    - hasReplied = false                                             │
│    - followUpStage NOT IN (REPLIED, DISQUALIFIED, MANUAL_REVIEW)   │
│                                                                      │
│  For each overdue prospect:                                         │
│    ✅ Enqueue: follow-up-scheduler                                  │
│    ✅ Log: STUCK_JOB_RECOVERED (reason: overdue)                   │
└─────────────────────────────────────────────────────────────────────┘
                                ↓
┌─────────────────────────────────────────────────────────────────────┐
│ CHECK 2: STUCK JOBS                                                 │
├─────────────────────────────────────────────────────────────────────┤
│  Find prospects where:                                               │
│    - scheduledJobId NOT NULL (has job ID)                           │
│    - pausedAutomation = false                                       │
│    - hasReplied = false                                             │
│                                                                      │
│  For each prospect:                                                 │
│    → Query BullMQ: getJob(scheduledJobId)                          │
│    → IF job is null OR completed OR failed:                         │
│        ✅ Enqueue: follow-up-scheduler                              │
│        ✅ Log: STUCK_JOB_RECOVERED (reason: job missing)           │
└─────────────────────────────────────────────────────────────────────┘
                                ↓
┌─────────────────────────────────────────────────────────────────────┐
│ CHECK 3: HIGH FAILURE COUNT                                         │
├─────────────────────────────────────────────────────────────────────┤
│  Find prospects where:                                               │
│    - failedAttempts >= 3                                            │
│    - reviewRequired = false (not yet flagged)                       │
│    - followUpStage != MANUAL_REVIEW                                 │
│                                                                      │
│  For each high-failure prospect:                                    │
│    ✅ Set reviewRequired = true                                     │
│    ✅ Set followUpStage = MANUAL_REVIEW                            │
│    ✅ Set leadStatus = REVIEW                                       │
│    ✅ Log: REVIEW_FLAGGED (reason: high failure count)             │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 5. Queue & Worker Architecture

```
┌──────────────────────────────────────────────────────────────────────┐
│                      BULLMQ ARCHITECTURE                             │
└──────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│                         REDIS (QUEUE STORAGE)                        │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  Queue: follow-up-scheduler                                         │
│  ├─ Jobs: { prospectId, currentStage, leadStatus, triggeredBy }    │
│  ├─ Priority: 10 (high)                                             │
│  ├─ Concurrency: 5                                                  │
│  └─ Purpose: Calculate next follow-up date and enqueue send        │
│                                                                      │
│  Queue: message-sender                                              │
│  ├─ Jobs: { prospectId, messageStage, messageContent, profileUrl } │
│  ├─ Priority: 5 (critical)                                          │
│  ├─ Concurrency: 3                                                  │
│  ├─ Rate Limit: 10 messages / 1 minute                             │
│  └─ Purpose: Call send-browser API to send message                 │
│                                                                      │
│  Queue: status-transition                                           │
│  ├─ Jobs: { prospectId, event, fromStatus, toStatus, ... }        │
│  ├─ Priority: 8 (medium-high)                                       │
│  ├─ Concurrency: 10                                                 │
│  └─ Purpose: Update prospect status/stage after events              │
│                                                                      │
└─────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│                         WORKERS (PROCESSORS)                         │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  Worker: followUpSchedulerWorker                                    │
│  ├─ Consumes: follow-up-scheduler queue                            │
│  ├─ Process:                                                        │
│  │   1. Fetch prospect                                             │
│  │   2. Check automation state (paused/replied/DQ)                 │
│  │   3. Calculate delay (0/3/4/1/2/35 days)                        │
│  │   4. Determine message content                                   │
│  │   5. Enqueue: message-sender (with delay)                       │
│  │   6. Update: scheduledJobId, nextFollowUpAt                     │
│  │   7. Log: MESSAGE_SCHEDULED event                               │
│  └─ Retry: 3 attempts, exponential backoff                         │
│                                                                      │
│  Worker: messageSenderWorker                                        │
│  ├─ Consumes: message-sender queue                                 │
│  ├─ Process:                                                        │
│  │   1. Fetch prospect                                             │
│  │   2. Double-check: pausedAutomation, hasReplied                │
│  │   3. POST /api/v1/messages/send-browser (axios)                │
│  │   4. On success:                                                 │
│  │      - Update: followUpStage, sentFlags, lastMessageSentAt     │
│  │      - Log: MESSAGE_SENT event                                  │
│  │      - Enqueue: follow-up-scheduler (for next message)         │
│  │   5. On failure:                                                 │
│  │      - Increment: failedAttempts                                │
│  │      - Log: MESSAGE_FAILED event                                │
│  │      - Re-throw (BullMQ retry)                                  │
│  │      - After 3 attempts: Flag for MANUAL_REVIEW                │
│  └─ Rate Limit: 10 msg/min, concurrency: 3                        │
│                                                                      │
│  Worker: statusTransitionWorker                                     │
│  ├─ Consumes: status-transition queue                              │
│  ├─ Process:                                                        │
│  │   1. Fetch prospect                                             │
│  │   2. Build update data based on event type                      │
│  │   3. Handle specific events:                                     │
│  │      - AUTOMATION_PAUSED → pausedAutomation = true             │
│  │      - AUTOMATION_RESUMED → pausedAutomation = false           │
│  │      - REVIEW_FLAGGED → reviewRequired = true                  │
│  │      - REPLIED → hasReplied = true, stage = REPLIED           │
│  │      - DISQUALIFIED → status = DQ, stage = DISQUALIFIED       │
│  │   4. Update prospect                                            │
│  │   5. Log: Event to LeadAutomationEvent                         │
│  └─ Retry: 5 attempts, exponential backoff                         │
│                                                                      │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 6. Database Schema Relationships

```
┌──────────────────────────────────────────────────────────────────────┐
│                          PROSPECT TABLE                              │
├──────────────────────────────────────────────────────────────────────┤
│  id                     UUID (PK)                                    │
│  tenantId               UUID (FK → Tenant)                           │
│  fullName               STRING                                       │
│  linkedInUrl            STRING                                       │
│                                                                       │
│  ─────────────────── AUTOMATION FIELDS ──────────────────           │
│  pausedAutomation       BOOLEAN (default: false)                    │
│  reviewRequired         BOOLEAN (default: false)                    │
│  automationPausedAt     DATETIME (nullable)                         │
│  automationPausedBy     STRING (nullable)                           │
│                                                                       │
│  followUpStage          ENUM (FollowUpStage)                        │
│  messageSequence        INT (0, 1, 2, 3)                            │
│                                                                       │
│  lastMessageSentAt      DATETIME (nullable)                         │
│  nextFollowUpAt         DATETIME (nullable)                         │
│  scheduledJobId         STRING (nullable, BullMQ job ID)            │
│                                                                       │
│  failedAttempts         INT (default: 0)                            │
│  lastFailureReason      TEXT (nullable)                             │
│                                                                       │
│  leadStatus             ENUM (LeadStatus)                           │
│  leadStatusUpdatedAt    DATETIME (nullable)                         │
│  leadStatusUpdatedBy    STRING (nullable)                           │
│                                                                       │
│  ─────────────────── MESSAGE TRACKING ──────────────────            │
│  sentFirstMessage       BOOLEAN (default: false)                    │
│  sentSecondMessage      BOOLEAN (default: false)                    │
│  sentThirdMessage       BOOLEAN (default: false)                    │
│  firstMessageSentAt     DATETIME (nullable)                         │
│  secondMessageSentAt    DATETIME (nullable)                         │
│  thirdMessageSentAt     DATETIME (nullable)                         │
│                                                                       │
│  adjustedMessage1       TEXT (nullable)                             │
│  adjustedMessage2       TEXT (nullable)                             │
│  adjustedMessage3       TEXT (nullable)                             │
│                                                                       │
│  hasReplied             BOOLEAN (default: false)                    │
│  repliedAt              DATETIME (nullable)                         │
│                                                                       │
│  RELATIONS:                                                          │
│    → automationEvents   LeadAutomationEvent[]                       │
└──────────────────────────────────────────────────────────────────────┘
                                ↓ (1:N)
┌──────────────────────────────────────────────────────────────────────┐
│                   LEADAUTOMATIONEVENT TABLE                          │
├──────────────────────────────────────────────────────────────────────┤
│  id                  UUID (PK)                                       │
│  prospectId          UUID (FK → Prospect, ON DELETE CASCADE)        │
│                                                                       │
│  eventType           ENUM (AutomationEventType)                     │
│  eventData           JSON (nullable, flexible event metadata)       │
│                                                                       │
│  fromStatus          STRING (nullable)                              │
│  toStatus            STRING (nullable)                              │
│  fromStage           ENUM (FollowUpStage, nullable)                 │
│  toStage             ENUM (FollowUpStage, nullable)                 │
│                                                                       │
│  scheduledFor        DATETIME (nullable, when job was scheduled)    │
│  executedAt          DATETIME (nullable, when job ran)              │
│  nextFollowUpAt      DATETIME (nullable, calculated next date)      │
│                                                                       │
│  success             BOOLEAN (default: true)                        │
│  errorMessage        TEXT (nullable)                                │
│  retryCount          INT (default: 0)                               │
│                                                                       │
│  jobId               STRING (nullable, BullMQ job ID)               │
│  triggeredBy         STRING (nullable, 'CRON'|'MANUAL'|userId)     │
│                                                                       │
│  createdAt           DATETIME (default: now())                      │
│                                                                       │
│  INDEXES:                                                            │
│    - prospectId                                                      │
│    - eventType                                                       │
│    - scheduledFor                                                    │
│    - executedAt                                                      │
│    - success                                                         │
└──────────────────────────────────────────────────────────────────────┘
```

---

## 7. State Machine Diagram

```
┌──────────────────────────────────────────────────────────────────────┐
│                    FOLLOW-UP STAGE STATE MACHINE                     │
└──────────────────────────────────────────────────────────────────────┘

                    ┌─────────────────────┐
                    │  NO_MESSAGE_SENT    │ ◄── Initial state
                    └─────────────────────┘
                              │
                              │ Message 1 sent
                              ↓
                    ┌─────────────────────┐
                    │  MESSAGE_1_SENT     │
                    └─────────────────────┘
                              │
                              │ Message 2 sent (3 days)
                              ↓
                    ┌─────────────────────┐
                    │  MESSAGE_2_SENT     │
                    └─────────────────────┘
                              │
                              │ Message 3 sent (4 days)
                              ↓
                    ┌─────────────────────┐
                    │  MESSAGE_3_SENT     │
                    └─────────────────────┘
                              │
                ┌─────────────┴─────────────┐
                │                           │
       IF leadStatus IN                IF leadStatus =
       (HOT,QUALIFIED,LTFU)           UNQUALIFIED/REVIEW
                │                           │
                ↓                           ↓
    ┌─────────────────────┐     ┌─────────────────────┐
    │    LTFU_ACTIVE      │     │   MANUAL_REVIEW     │
    │  (perpetual cycle)   │     │  (wait for user)    │
    └─────────────────────┘     └─────────────────────┘
                │                           │
                │ User approves             │
                └───────────────────────────┘
                              │
                              ↓
                    Back to LTFU_ACTIVE


TERMINAL STATES (automation stops):
    ┌─────────────────────┐
    │      REPLIED        │ ← hasReplied = true
    └─────────────────────┘

    ┌─────────────────────┐
    │   DISQUALIFIED      │ ← leadStatus = DISQUALIFIED
    └─────────────────────┘
```

---

**End of Visual Diagrams** 📊
