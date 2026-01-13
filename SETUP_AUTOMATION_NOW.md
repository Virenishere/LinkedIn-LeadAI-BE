# 🚀 Setup Automation System - Quick Start

**Status:** Code Implemented ✅  
**Time Required:** 10 minutes

---

## ⚡ Quick Setup (3 Commands)

### 1. Run Database Migration

```bash
cd backend

# Generate Prisma client with new fields
npm run prisma:generate

# Create and apply migration
npx prisma migrate dev --name add_automation_lifecycle

# Migrate existing prospect data
npx tsx scripts/migrate-prospect-automation-fields.ts
```

### 2. Start Redis (if not running)

```bash
docker start redis-server
# OR
docker run -d --name redis-server -p 6379:6379 redis:7-alpine
```

### 3. Build and Start Backend

```bash
npm run build
npm start
```

**Look for these log messages:**
```
✅ Follow-Up Scheduler Worker started
✅ Message Sender Worker started  
✅ Status Transition Worker started
✅ Automation Monitor Cron started (runs every 15 minutes)
✅ Automation Trigger Cron started (runs every hour)
```

---

## ✅ What Happens Automatically

### **Every Hour:**
- Automation Trigger Cron finds prospects ready to start
- Prospects with `adjustedMessage1` generated → automation starts
- Message 1 scheduled immediately (with 0-2 hour variance)

### **Every 15 Minutes:**
- Automation Monitor Cron checks for:
  - Overdue follow-ups → re-enqueues
  - Stuck jobs → recovers
  - High failure count → flags for review

### **When Message Sends:**
1. Message Sender Worker adds 1-3 min delay (human-like)
2. Calls `send-browser` service
3. Updates prospect status
4. Schedules next follow-up:
   - Message 1 → Message 2 (3 days)
   - Message 2 → Message 3 (4 days)
   - Message 3 → LTFU (based on lead status)

---

## 🧪 Test It

### **Test 1: Check Automation Status**

```bash
# Replace PROSPECT_ID with actual ID
curl -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  http://localhost:8000/api/v1/prospects/PROSPECT_ID/automation-status
```

**Expected Response:**
```json
{
  "success": true,
  "data": {
    "automationState": {
      "isActive": true,
      "followUpStage": "NO_MESSAGE_SENT",
      "leadStatus": "UNQUALIFIED",
      "nextFollowUpAt": null
    },
    "messageTimeline": [],
    "ltfuInfo": {
      "recommendedAction": "Please qualify this lead to enable automated follow-ups"
    }
  }
}
```

### **Test 2: Trigger Automation for Ready Prospect**

```bash
# Find a prospect with messages generated
# Then manually trigger (or wait for hourly cron)

# Via API (if you add endpoint):
# POST /api/v1/prospects/:id/automation/trigger
```

### **Test 3: Check Automation Stats**

```bash
curl -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  http://localhost:8000/api/v1/prospects/automation/stats
```

---

## 📋 Automation Flow Summary

```
Prospect Created
    ↓
Messages Generated (adjustedMessage1/2/3)
    ↓
Status = READY_TO_SEND
    ↓
[Automation Trigger Cron] Finds prospect (every hour)
    ↓
Enqueue: follow-up-scheduler
    ↓
[Scheduler Worker] Calculates delay (0ms for Message 1)
    ↓
Enqueue: message-sender (with delay)
    ↓
[Message Sender Worker] Waits for delay + 1-3 min human delay
    ↓
Calls: send-browser service
    ↓
Message 1 Sent ✅
    ↓
Update: followUpStage = MESSAGE_1_SENT
    ↓
Enqueue: follow-up-scheduler (for Message 2)
    ↓
[Scheduler Worker] Calculates delay (3 days + variance)
    ↓
[Wait 3 days...]
    ↓
[Message Sender Worker] Sends Message 2
    ↓
[Wait 4 days...]
    ↓
[Message Sender Worker] Sends Message 3
    ↓
Check leadStatus:
  - HOT_LEAD → LTFU in 1 day
  - QUALIFIED → LTFU in 2 days
  - LTFU → LTFU in 35 days
  - UNQUALIFIED → Flag for REVIEW
    ↓
[LTFU Cycle Continues...]
```

---

## 🎯 Manual Actions Available

### **Via API:**

1. **Pause Automation**
   ```bash
   POST /api/v1/prospects/:id/automation/pause
   ```

2. **Resume Automation**
   ```bash
   POST /api/v1/prospects/:id/automation/resume
   ```

3. **Force Send Message**
   ```bash
   POST /api/v1/prospects/:id/automation/force-send
   Body: { "messageStage": 1 }
   ```

4. **Change Lead Status**
   ```bash
   PUT /api/v1/prospects/:id/lead-status
   Body: { "leadStatus": "QUALIFIED" }
   ```

5. **Reschedule Follow-Up**
   ```bash
   POST /api/v1/prospects/:id/automation/reschedule
   Body: { "nextFollowUpAt": "2026-01-20T09:00:00Z" }
   ```

---

## 🔍 Monitoring

### **Check Queue Health**
```bash
GET /api/v1/prospects/automation/stats
```

**Response includes:**
- Active automation count
- Paused automation count
- Needs review count
- Counts by stage (NO_MESSAGE_SENT, MESSAGE_1_SENT, etc.)
- Counts by lead status (HOT_LEAD, QUALIFIED, etc.)
- Upcoming follow-ups (next 24h, 7d, 30d)
- Queue health (waiting, active, delayed, failed jobs)

### **Check Automation Events**
```sql
SELECT * FROM "LeadAutomationEvent" 
WHERE "prospectId" = 'YOUR_PROSPECT_ID' 
ORDER BY "createdAt" DESC 
LIMIT 10;
```

---

## ⚠️ Important Notes

1. **Old Cron Still Active**: The existing `process-message-sending.ts` cron is still running. You may want to disable it after testing:
   ```typescript
   // In src/crons/index.ts, comment out:
   // startMessageSendingCron();
   ```

2. **Human-Like Delays**: 
   - Scheduled times have 0-2 hour random variance
   - Pre-send delay: 1-3 minutes
   - Rate limit: 10 messages/minute
   - Concurrency: 3 max

3. **LTFU After Message 3**:
   - If `leadStatus` is `UNQUALIFIED` → automatically flagged for `REVIEW`
   - User must set status (HOT_LEAD, QUALIFIED, LTFU) to continue automation
   - Or approve via `POST /api/v1/prospects/:id/automation/approve-review`

4. **Stopped Automatically When**:
   - Prospect replies (`hasReplied = true`)
   - User pauses automation
   - Lead disqualified
   - 3+ consecutive failures (flagged for review)

---

## 🐛 Troubleshooting

### **Workers Not Starting**
- Check Redis: `docker ps | grep redis-server`
- Check logs for errors
- Verify Prisma client generated: `npm run prisma:generate`

### **Messages Not Sending**
- Check LinkedIn session: `GET /api/v1/messages/browser-session-status`
- Check worker logs
- Check `failedAttempts` in database (if >= 3, needs review)

### **Automation Not Starting**
- Check prospect has `adjustedMessage1` generated
- Check status is `READY_TO_SEND` or `ACCEPTED_REQUEST`
- Check `followUpStage` is `NO_MESSAGE_SENT`
- Wait for hourly cron OR manually trigger

---

## 📊 Next Steps

1. ✅ **Test with 1-2 prospects** (manual trigger or wait for cron)
2. ✅ **Verify messages send** (check LinkedIn)
3. ✅ **Verify status updates** (check database)
4. ✅ **Test manual actions** (pause/resume/force-send)
5. ✅ **Monitor for 24 hours** (check queue health, events)
6. ✅ **Deploy to production** (after testing)

---

## 🎉 Success!

Your automation system is now:
- ✅ **Fully implemented** (all code written)
- ✅ **Human-like** (random delays, rate limiting)
- ✅ **Fault-tolerant** (retry logic, recovery cron)
- ✅ **Transparent** (audit log, status tracking)
- ✅ **Manual control** (pause, resume, force send)

**Ready to test!** Start with the 3 commands above. 🚀
