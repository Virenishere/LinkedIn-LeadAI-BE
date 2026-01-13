# LinkedIn Automation Lifecycle System

> **Production-ready automation system for LinkedIn lead follow-ups**

---

## 📖 Overview

This is a complete implementation plan for transforming your LinkedIn lead generation system from **manual cron-based sending** to a **production-ready queue-based automation system** with:

- ✅ **Dynamic follow-up scheduling** (Message 1 → 2 → 3 → LTFU)
- ✅ **Deterministic LTFU rules** (Hot Lead: 1 day, Qualified: 2 days, LTFU: 35 days)
- ✅ **Full transparency** (dashboard + complete audit trail)
- ✅ **Manual overrides** (pause, resume, force send, reschedule)
- ✅ **Fault-tolerant** (stuck job recovery, retry with backoff)
- ✅ **Reuses existing API** (`POST /api/v1/messages/send-browser`)

---

## 📚 Documentation

| Document | Purpose | When to Read |
|----------|---------|--------------|
| **[QUICK_START_GUIDE.md](./QUICK_START_GUIDE.md)** | Setup + testing (30 min) | Start here! |
| **[LINKEDIN_AUTOMATION_LIFECYCLE_PLAN.md](./LINKEDIN_AUTOMATION_LIFECYCLE_PLAN.md)** | Complete implementation plan (detailed) | For deep dive |
| **[ADDITIONAL_REQUIREMENTS.md](./ADDITIONAL_REQUIREMENTS.md)** | What you need to add to existing backend | Review after reading plan |
| **[IMPLEMENTATION_CHECKLIST.md](./IMPLEMENTATION_CHECKLIST.md)** | Phase-by-phase checklist | During implementation |

---

## 🏗️ Architecture

```
┌──────────────────────────────────────────────────────────────────┐
│                      User Dashboard (Frontend)                   │
│   View status • Pause/Resume • Force Send • Change Status       │
└──────────────────────────────────────────────────────────────────┘
                                  ↕️
┌──────────────────────────────────────────────────────────────────┐
│                     Backend API (8 Endpoints)                    │
│  /automation-status • /pause • /resume • /force-send • etc.     │
└──────────────────────────────────────────────────────────────────┘
                                  ↕️
┌──────────────────────────────────────────────────────────────────┐
│              BullMQ Queues (Redis) - 3 Queues                    │
│  Follow-Up Scheduler • Message Sender • Status Transition        │
└──────────────────────────────────────────────────────────────────┘
                                  ↕️
┌──────────────────────────────────────────────────────────────────┐
│                    BullMQ Workers (3 Workers)                    │
│  Scheduler Worker • Sender Worker • Transition Worker            │
└──────────────────────────────────────────────────────────────────┘
                                  ↕️
┌──────────────────────────────────────────────────────────────────┐
│            PostgreSQL (Prospect + LeadAutomationEvent)           │
└──────────────────────────────────────────────────────────────────┘
```

---

## ⚡ Quick Start

### 1. Prerequisites
```bash
# Check versions
node -v    # v18+
npm -v
docker -v  # For Redis

# Install dependencies
cd backend
npm install
```

### 2. Start Redis
```bash
# Option A: Local Docker
docker run -d --name redis-server -p 6379:6379 redis:7-alpine

# Option B: Upstash (Cloud)
# Sign up at https://upstash.com and copy REDIS_URL
```

### 3. Update Environment
```bash
# Add to .env
REDIS_URL=redis://localhost:6379
API_BASE_URL=http://localhost:8000
AUTOMATION_ENABLED=true
```

### 4. Run Migration
```bash
# Update schema.prisma (see LINKEDIN_AUTOMATION_LIFECYCLE_PLAN.md Section 3.A)
npm run prisma:generate
npx prisma migrate dev --name add_automation_lifecycle
```

### 5. Create Files
See **[IMPLEMENTATION_CHECKLIST.md](./IMPLEMENTATION_CHECKLIST.md)** for complete file list:
- 3 Queue files (`src/queues/*.queue.ts`)
- 3 Worker files (`src/workers/*.worker.ts`)
- 1 Service file (`src/services/ltfu-calculator.service.ts`)
- 1 Cron file (`src/crons/automation-monitor.cron.ts`)

### 6. Build & Start
```bash
npm run build
npm start

# Check logs for:
# ✅ Follow-Up Scheduler Worker started
# ✅ Message Sender Worker started
# ✅ Status Transition Worker started
```

### 7. Test
```bash
# Test queue health
curl http://localhost:8000/admin/queues

# Test automation endpoint
curl -X POST http://localhost:8000/api/v1/prospects/:id/automation/force-send \
  -H "Authorization: Bearer YOUR_JWT" \
  -d '{"messageStage": 1}'
```

---

## 🎯 Key Features

### 1. Dynamic Follow-Up Scheduling
- **Message 1** → immediately
- **Message 2** → 3 days after Message 1
- **Message 3** → 4 days after Message 2
- **LTFU** → based on lead status (1/2/35 days)

### 2. LTFU (Long-Term Follow-Up) Rules
| Lead Status | Follow-Up Interval | Auto-Send |
|-------------|-------------------|-----------|
| 🚀 Hot Lead | 1 day | ✅ Yes |
| 🔥 Qualified | 2 days | ✅ Yes |
| 📆 LTFU | 35 days | ✅ Yes |
| ⚠️ Review | Manual | ❌ No |
| ❓ Unqualified | Manual | ❌ No |
| ❌ Disqualified | Stopped | ❌ No |

### 3. Manual Overrides
- **Pause/Resume** - Stop automation per lead
- **Force Send** - Send message immediately
- **Reschedule** - Change next follow-up date
- **Change Status** - Update lead status (Hot/Qualified/LTFU/Review)
- **Approve Review** - Resolve review state and resume automation

### 4. Fault Tolerance
- **Retry Logic** - 3 attempts with exponential backoff
- **Stuck Job Recovery** - Cron catches and re-enqueues every 15 min
- **Idempotency** - Duplicate jobs prevented with unique keys
- **Audit Trail** - Every action logged to `LeadAutomationEvent`

---

## 📊 Dashboard Features

### Lead Detail Page
- ✅ Automation status (Active/Paused/Review)
- ✅ Current stage (Message 1/2/3/LTFU)
- ✅ Next follow-up date
- ✅ Message timeline (sent/scheduled)
- ✅ Activity log (all events)
- ✅ Action buttons (pause, send now, reschedule)

### Bulk Dashboard
- ✅ Stats overview (active, paused, review, DQ)
- ✅ Leads table with filters
- ✅ Upcoming follow-ups (24h/7d/30d)
- ✅ Queue health metrics

### Review Queue
- ✅ Leads needing review
- ✅ AI recommendations
- ✅ Approve/reject actions

---

## 🔧 Technical Stack

| Component | Technology |
|-----------|-----------|
| Backend | Node.js + TypeScript + Express |
| Database | PostgreSQL (Neon/Supabase) |
| ORM | Prisma |
| Queue | BullMQ + Redis |
| Scheduler | node-cron |
| Message Sending | Playwright (browser automation) |

---

## 📁 Project Structure

```
backend/
├── src/
│   ├── queues/
│   │   ├── follow-up-scheduler.queue.ts  (NEW)
│   │   ├── message-sender.queue.ts       (UPDATE)
│   │   └── status-transition.queue.ts    (NEW)
│   ├── workers/
│   │   ├── follow-up-scheduler.worker.ts (NEW)
│   │   ├── message-sender.worker.ts      (NEW)
│   │   └── status-transition.worker.ts   (NEW)
│   ├── services/
│   │   ├── ltfu-calculator.service.ts    (NEW)
│   │   └── automation.service.ts         (NEW)
│   ├── crons/
│   │   └── automation-monitor.cron.ts    (NEW)
│   ├── modules/prospects/
│   │   ├── automation.controller.ts      (NEW)
│   │   └── automation-events.controller.ts (NEW)
│   └── db/prisma/
│       └── schema.prisma                 (UPDATE)
├── QUICK_START_GUIDE.md
├── LINKEDIN_AUTOMATION_LIFECYCLE_PLAN.md
├── ADDITIONAL_REQUIREMENTS.md
└── IMPLEMENTATION_CHECKLIST.md
```

---

## 🎓 Implementation Phases

| Phase | Duration | Status |
|-------|----------|--------|
| **Phase 1:** Database Schema | Week 1 | ⬜ Not Started |
| **Phase 2:** Queue Infrastructure | Week 1-2 | ⬜ Not Started |
| **Phase 3:** Workers | Week 2-3 | ⬜ Not Started |
| **Phase 4:** LTFU Logic | Week 3 | ⬜ Not Started |
| **Phase 5:** Cron Monitor | Week 4 | ⬜ Not Started |
| **Phase 6:** Backend APIs | Week 4-5 | ⬜ Not Started |
| **Phase 7:** Frontend UI | Week 5-6 | ⬜ Not Started |
| **Phase 8:** Testing & QA | Week 6-7 | ⬜ Not Started |
| **Phase 9:** Deployment | Week 7 | ⬜ Not Started |
| **Phase 10:** Documentation | Week 8 | ⬜ Not Started |

**Total Duration:** 8 weeks  
**Team Size:** 2-3 developers

---

## 🧪 Testing Strategy

### Unit Tests
- ✅ LTFU calculator logic
- ✅ Queue idempotency
- ✅ Helper functions

### Integration Tests
- ✅ Worker job processing
- ✅ Message sending flow
- ✅ Status transitions

### E2E Tests
- ✅ Complete automation lifecycle (Message 1→2→3→LTFU)
- ✅ Manual overrides (pause/resume/force-send)
- ✅ Review queue workflow

### Load Tests
- ✅ 1000+ concurrent leads
- ✅ Queue performance under load
- ✅ Database query performance

---

## 🚀 Deployment

### Staging
```bash
# Deploy to staging
git pull
npm install
npm run prisma:migrate:deploy
npm run build
npm start

# Monitor for 3 days
# - Check queue health
# - Verify messages sending
# - Test manual actions
```

### Production (Gradual Rollout)
1. **10% of leads** → Monitor 24 hours
2. **50% of leads** → Monitor 24 hours
3. **100% of leads** → Full deployment

### Rollback Plan
- Pause all automation (set `pausedAutomation = true`)
- Stop workers (SIGTERM)
- Drain queues
- Revert to old cron-based system if needed

---

## 📈 Monitoring & Alerts

### Key Metrics
- **Queue Health** - Jobs waiting/active/failed
- **Message Success Rate** - % of messages sent successfully
- **Lead Distribution** - Count by stage and status
- **LTFU Distribution** - Hot/Qualified/LTFU breakdown

### Health Checks
```bash
# Queue health
curl http://localhost:8000/admin/queues

# Automation stats
curl http://localhost:8000/api/v1/prospects/automation/stats
```

### Alerts (Slack/Discord)
- Failed jobs > 10%
- Queue processing stopped
- High failure rate for specific lead

---

## 🐛 Common Issues

### Redis Connection Failed
```bash
# Check Redis running
docker ps | grep redis-server

# Restart Redis
docker restart redis-server
```

### Workers Not Processing Jobs
1. Check worker logs for errors
2. Check queue is not paused: `await queue.resume()`
3. Check Redis connection

### Messages Not Sending
1. Verify send-browser API works
2. Check LinkedIn session valid (li_at cookie)
3. Check rate limits not exceeded

---

## 📞 Support

- **Questions?** Review detailed plan: `LINKEDIN_AUTOMATION_LIFECYCLE_PLAN.md`
- **Bugs?** Check troubleshooting: `QUICK_START_GUIDE.md`
- **Implementation?** Follow checklist: `IMPLEMENTATION_CHECKLIST.md`

---

## 🎉 Success Criteria

✅ **System is working when:**
- Workers start without errors
- Test message sends successfully
- Prospect status updates after send
- Events logged in database
- Next message scheduled with correct delay
- Bull Board shows delayed jobs
- Cron recovers stuck jobs

---

## 📝 License

Proprietary - Internal Use Only

---

**Ready to start?** Read **[QUICK_START_GUIDE.md](./QUICK_START_GUIDE.md)** first! 🚀
