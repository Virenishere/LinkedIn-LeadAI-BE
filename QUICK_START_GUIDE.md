# LinkedIn Automation Lifecycle - Quick Start Guide

**Get up and running in 30 minutes!**

---

## 🎯 Goal

Transform your LinkedIn outreach from manual cron-based sending to a **production-ready queue-based automation system** with:
- ✅ Dynamic follow-up scheduling (Message 1 → 2 → 3 → LTFU)
- ✅ Deterministic LTFU rules (Hot Lead, Qualified, LTFU, Review)
- ✅ Full transparency (dashboard + audit logs)
- ✅ Manual overrides (pause, force send, reschedule)

---

## 📚 Documentation Structure

Read in this order:

1. **`QUICK_START_GUIDE.md`** ← You are here! (Overview + Setup)
2. **`LINKEDIN_AUTOMATION_LIFECYCLE_PLAN.md`** (Detailed implementation plan)
3. **`ADDITIONAL_REQUIREMENTS.md`** (What you need to add to existing backend)
4. **`IMPLEMENTATION_CHECKLIST.md`** (Phase-by-phase checklist)

---

## 🏗️ System Architecture (High-Level)

```
┌─────────────────────────────────────────────────────────────┐
│                   User Dashboard (Frontend)                 │
│  - View automation status                                   │
│  - Pause/resume leads                                       │
│  - Change lead status (Hot/Qualified/LTFU/Review)          │
│  - Force send, reschedule, approve reviews                 │
└─────────────────────────────────────────────────────────────┘
                              ↕️ HTTP API
┌─────────────────────────────────────────────────────────────┐
│              Backend API (Node.js + Express)                │
│  - 8 automation endpoints                                   │
│  - Enqueue jobs to BullMQ                                   │
│  - Query automation status                                  │
└─────────────────────────────────────────────────────────────┘
                              ↕️ Redis
┌─────────────────────────────────────────────────────────────┐
│                    BullMQ Queues (Redis)                    │
│  ┌─────────────────┐  ┌─────────────────┐  ┌─────────────┐│
│  │ Follow-Up       │  │ Message Sender  │  │   Status    ││
│  │ Scheduler       │  │                 │  │ Transition  ││
│  │ (calculate      │  │ (calls send-    │  │ (updates    ││
│  │  next date)     │  │  browser API)   │  │  prospect)  ││
│  └─────────────────┘  └─────────────────┘  └─────────────┘│
└─────────────────────────────────────────────────────────────┘
                              ↕️ Consume
┌─────────────────────────────────────────────────────────────┐
│                  BullMQ Workers (Processors)                │
│  - Scheduler Worker: Calculate delays, enqueue sends       │
│  - Sender Worker: POST /messages/send-browser              │
│  - Transition Worker: Update prospect status/stage         │
└─────────────────────────────────────────────────────────────┘
                              ↕️ CRON (every 15 min)
┌─────────────────────────────────────────────────────────────┐
│              Automation Monitor (Recovery Cron)             │
│  - Catch overdue follow-ups → re-enqueue                   │
│  - Catch stuck jobs → re-enqueue                           │
│  - Flag high-failure leads → manual review                 │
└─────────────────────────────────────────────────────────────┘
                              ↕️ Prisma ORM
┌─────────────────────────────────────────────────────────────┐
│                PostgreSQL Database (Neon/Supabase)          │
│  - Prospect (automation fields, timing, status)            │
│  - LeadAutomationEvent (audit trail for every action)      │
└─────────────────────────────────────────────────────────────┘
```

---

## 🚀 Quick Setup (Local Development)

### Step 1: Prerequisites

**Check you have:**
```bash
node -v    # v18+ required
npm -v
docker -v  # For local Redis
```

**Install dependencies (if missing):**
```bash
cd backend
npm install
```

---

### Step 2: Start Redis (Local)

**Option A: Docker (Recommended)**
```bash
docker run -d \
  --name redis-server \
  -p 6379:6379 \
  redis:7-alpine \
  redis-server --appendonly yes

# Verify
docker ps | grep redis-server
```

**Option B: Upstash (Cloud - Free Tier)**
1. Sign up: https://upstash.com
2. Create Redis database
3. Copy connection URL
4. Set in `.env`: `REDIS_URL=redis://...`

---

### Step 3: Update Environment Variables

**Add to `.env`:**
```bash
# Redis (required)
REDIS_URL=redis://localhost:6379

# Automation System (required)
API_BASE_URL=http://localhost:8000
AUTOMATION_ENABLED=true
AUTOMATION_DRY_RUN=false

# Queue Concurrency (optional, defaults shown)
QUEUE_CONCURRENCY_SCHEDULER=5
QUEUE_CONCURRENCY_SENDER=3
QUEUE_CONCURRENCY_TRANSITION=10

# Message Rate Limiting (optional)
MESSAGE_RATE_LIMIT_MAX=10
MESSAGE_RATE_LIMIT_DURATION=60000
```

---

### Step 4: Run Database Migration

**Update Prisma schema:**
```bash
# Open src/db/prisma/schema.prisma
# Copy schema changes from LINKEDIN_AUTOMATION_LIFECYCLE_PLAN.md Section 3.A
```

**Run migration:**
```bash
npm run prisma:generate
npx prisma migrate dev --name add_automation_lifecycle

# This will:
# - Create new fields on Prospect table
# - Create LeadAutomationEvent table
# - Create new enums
# - Backfill existing data
```

**Verify migration:**
```bash
npm run prisma:studio
# Check:
# - Prospect table has new fields (pausedAutomation, followUpStage, etc.)
# - LeadAutomationEvent table exists
```

---

### Step 5: Create Queue Files

**Create 3 queue files:**

1. **`src/queues/follow-up-scheduler.queue.ts`**
   - Copy code from plan Section 4.B.1

2. **`src/queues/status-transition.queue.ts`**
   - Copy code from plan Section 4.B.3

3. **Update `src/queues/message.queue.ts`** (rename to message-sender)
   - Copy code from plan Section 4.B.2

4. **Update `src/queues/index.ts`**
   ```typescript
   export { followUpSchedulerQueue } from './follow-up-scheduler.queue.js';
   export { messageSenderQueue } from './message-sender.queue.js';
   export { statusTransitionQueue } from './status-transition.queue.js';
   ```

---

### Step 6: Create Worker Files

**Create 3 worker files:**

1. **`src/workers/follow-up-scheduler.worker.ts`**
   - Copy code from plan Section 4.C.1

2. **`src/workers/message-sender.worker.ts`**
   - Copy code from plan Section 4.C.2

3. **`src/workers/status-transition.worker.ts`**
   - Copy code from plan Section 4.C.3

4. **Update `src/workers/index.ts`**
   ```typescript
   import { followUpSchedulerWorker } from './follow-up-scheduler.worker.js';
   import { messageSenderWorker } from './message-sender.worker.js';
   import { statusTransitionWorker } from './status-transition.worker.js';

   export { 
     followUpSchedulerWorker,
     messageSenderWorker,
     statusTransitionWorker,
   };
   ```

---

### Step 7: Create LTFU Service

**Create `src/services/ltfu-calculator.service.ts`**
- Copy code from plan Section 6.A

---

### Step 8: Create Automation Monitor Cron

**Create `src/crons/automation-monitor.cron.ts`**
- Copy code from plan Section 7.B

**Update `src/crons/index.ts`**
```typescript
import { startAutomationMonitorCron } from './automation-monitor.cron.js';

export function startAllCronJobs() {
  // ... existing crons ...
  startAutomationMonitorCron();
}
```

---

### Step 9: Build and Start Backend

```bash
npm run build
npm start
```

**Check logs for:**
```
✅ Follow-Up Scheduler Worker started
✅ Message Sender Worker started
✅ Status Transition Worker started
✅ Automation Monitor Cron started (runs every 15 minutes)
```

---

### Step 10: Test the System

#### A. Test Queue Creation
```bash
# In another terminal
node --loader tsx --experimental-specifier-resolution=node

# In Node REPL:
const { enqueueFollowUpSchedule } = require('./src/queues/follow-up-scheduler.queue.ts');

await enqueueFollowUpSchedule({
  prospectId: 'test-prospect-id',
  tenantId: 'test-tenant-id',
  currentStage: 'NO_MESSAGE_SENT',
  leadStatus: 'UNQUALIFIED',
  triggeredBy: 'MANUAL_TEST',
});

# Check logs - should see:
# [Follow-Up Scheduler] Enqueued job: lead-schedule-test-prospect-id-...
```

#### B. Test Message Sending (End-to-End)
1. Create a test prospect in database:
   ```sql
   INSERT INTO "Prospect" (
     id, tenantId, linkedInUrl, firstName, lastName, fullName, 
     status, followUpStage, adjustedMessage1, adjustedMessage2, adjustedMessage3
   ) VALUES (
     'test-123', 'your-tenant-id', 'https://linkedin.com/in/testuser',
     'Test', 'User', 'Test User',
     'READY_TO_SEND', 'NO_MESSAGE_SENT',
     'Hello, this is message 1',
     'Hello, this is message 2',
     'Hello, this is message 3'
   );
   ```

2. Trigger automation:
   ```bash
   curl -X POST http://localhost:8000/api/v1/prospects/test-123/automation/force-send \
     -H "Authorization: Bearer YOUR_JWT_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"messageStage": 1}'
   ```

3. Check logs - should see:
   ```
   [Message Sender Worker] Sending message 1 to prospect: test-123
   [Message Sender Worker] Message 1 sent successfully to: Test User
   [Scheduler Worker] Scheduled message 2 for Test User, scheduled at: 2026-01-16T09:00:00Z
   ```

4. Verify in database:
   ```sql
   SELECT followUpStage, sentFirstMessage, nextFollowUpAt FROM "Prospect" WHERE id = 'test-123';
   -- Should show: MESSAGE_1_SENT, true, (3 days from now)

   SELECT * FROM "LeadAutomationEvent" WHERE prospectId = 'test-123' ORDER BY createdAt DESC;
   -- Should show: MESSAGE_SENT event
   ```

---

## 🎛️ BullMQ Dashboard (Optional but Recommended)

**Install Bull Board:**
```bash
npm install @bull-board/express @bull-board/api
```

**Create `src/config/bull-board.ts`:**
```typescript
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { 
  followUpSchedulerQueue, 
  messageSenderQueue, 
  statusTransitionQueue 
} from '../queues/index.js';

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

**Mount in `src/index.ts`:**
```typescript
import { serverAdapter } from './config/bull-board.js';

// After all routes
app.use('/admin/queues', serverAdapter.getRouter());
```

**Access:** http://localhost:8000/admin/queues

---

## 🐛 Troubleshooting

### Redis Connection Failed
**Error:** `❌ Redis connection failed`

**Solution:**
```bash
# Check Redis is running
docker ps | grep redis-server

# If not running
docker start redis-server

# Or restart
docker restart redis-server

# Test connection
redis-cli ping
# Should return: PONG
```

---

### Workers Not Starting
**Error:** No worker logs on startup

**Solution:**
```bash
# Check workers are imported in src/workers/index.ts
# Check syntax errors
npm run build

# Check logs
tail -f logs/app.log
```

---

### Jobs Not Processing
**Symptoms:** Jobs added to queue but not processing

**Solution:**
1. Check worker is running (logs)
2. Check queue health:
   ```bash
   curl http://localhost:8000/admin/queues
   ```
3. Check for paused queue:
   ```typescript
   const isPaused = await messageSenderQueue.isPaused();
   if (isPaused) await messageSenderQueue.resume();
   ```

---

### Messages Not Sending
**Symptoms:** Worker processes job but message not sent

**Solution:**
1. Check send-browser API is working:
   ```bash
   curl -X POST http://localhost:8000/api/v1/messages/send-browser \
     -H "Content-Type: application/json" \
     -d '{
       "profileUrl": "https://linkedin.com/in/testuser",
       "message": "Test message"
     }'
   ```
2. Check LinkedIn session is valid (li_at cookie)
3. Check worker logs for errors

---

## 📊 Monitoring & Health Checks

### Queue Health
```bash
curl http://localhost:8000/admin/queues
```

### Automation Stats
```bash
curl -H "Authorization: Bearer YOUR_JWT" \
  http://localhost:8000/api/v1/prospects/automation/stats
```

### Recent Events for a Lead
```bash
curl -H "Authorization: Bearer YOUR_JWT" \
  http://localhost:8000/api/v1/prospects/PROSPECT_ID/events
```

---

## 🎓 Next Steps

### For Development:
1. ✅ Complete all phases in `IMPLEMENTATION_CHECKLIST.md`
2. ✅ Create backend API endpoints (Phase 6)
3. ✅ Build frontend UI (Phase 7)
4. ✅ Write tests (Phase 8)

### For Production:
1. ✅ Provision cloud Redis (Upstash/Render)
2. ✅ Set environment variables
3. ✅ Deploy to staging, monitor for 3 days
4. ✅ Gradual rollout to production (10% → 50% → 100%)
5. ✅ Monitor queue health daily

---

## 📞 Support & Resources

- **Detailed Plan:** `LINKEDIN_AUTOMATION_LIFECYCLE_PLAN.md`
- **Requirements:** `ADDITIONAL_REQUIREMENTS.md`
- **Checklist:** `IMPLEMENTATION_CHECKLIST.md`
- **BullMQ Docs:** https://docs.bullmq.io
- **Prisma Docs:** https://www.prisma.io/docs

---

## 🚦 System Status Indicators

**Healthy System:**
```
✅ Redis connected
✅ 3 workers running
✅ Cron job running every 15 min
✅ Messages being sent
✅ Events logged to database
✅ <5% failed jobs in queue
```

**Unhealthy System (Needs Attention):**
```
❌ Redis connection errors
❌ Workers not starting
❌ >10% failed jobs
❌ Stuck jobs not being recovered
❌ No events in LeadAutomationEvent table
```

---

## 🎉 Success Checklist

You know the system is working when:
- [x] Workers start without errors
- [x] Test message sends successfully
- [x] Prospect's `followUpStage` updates after send
- [x] Event logged in `LeadAutomationEvent` table
- [x] Next message scheduled in queue (3 days delay)
- [x] Bull Board shows delayed job
- [x] Cron catches and recovers stuck jobs

---

**Ready to build? Start with Phase 1 in `IMPLEMENTATION_CHECKLIST.md`!** 🚀
