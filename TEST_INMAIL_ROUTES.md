# InMail Routes Testing Guide

## ✅ Routes Status

All InMail routes are properly configured and should be accessible at:
- Base URL: `http://localhost:8000/api/v1/inmail`

## 📍 Route Registration Chain

```
src/index.ts (line 472)
  └─> app.use('/api/v1', routes)
      └─> src/routes/index.ts (line 60)
          └─> router.use('/inmail', inmailRoutes)
              └─> src/modules/inmail/inmail.routes.ts
                  └─> All InMail endpoints
```

## 🔧 If Routes Are Not Working

### Step 1: Restart Backend Server

The backend needs to be restarted to pick up the new routes:

```bash
# If using npm
npm run dev

# If using PM2
pm2 restart linkedin-inmail-backend

# Or stop and start
pm2 stop linkedin-inmail-backend
npm run build
pm2 start dist/index.js --name "linkedin-inmail-backend"
```

### Step 2: Verify Server is Running

```bash
# Check if server is running
curl http://localhost:8000/health

# Should return: {"status":"ok"}
```

### Step 3: Test InMail Routes (No Auth)

```bash
# Test stats endpoint (will return 401 without auth, but proves route exists)
curl http://localhost:8000/api/v1/inmail/stats

# Expected: {"success":false,"error":"Unauthorized"} or similar
# If you get 404, the route is not registered
```

### Step 4: Test with Authentication

First, get an auth token:

```bash
# Login to get token
curl -X POST http://localhost:8000/api/v1/auth/user/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "your@email.com",
    "password": "yourpassword"
  }'

# Copy the accessToken from response
```

Then test InMail routes:

```bash
TOKEN="your_access_token_here"

# Test workflow stats
curl http://localhost:8000/api/v1/inmail/workflow-stats \
  -H "Authorization: Bearer $TOKEN"

# Test regular stats
curl http://localhost:8000/api/v1/inmail/stats \
  -H "Authorization: Bearer $TOKEN"

# Test pending generation
curl http://localhost:8000/api/v1/inmail/pending-generation \
  -H "Authorization: Bearer $TOKEN"

# Test to-review
curl http://localhost:8000/api/v1/inmail/to-review \
  -H "Authorization: Bearer $TOKEN"

# Test ready-to-send
curl http://localhost:8000/api/v1/inmail/ready-to-send \
  -H "Authorization: Bearer $TOKEN"

# Test needing-followup
curl http://localhost:8000/api/v1/inmail/needing-followup \
  -H "Authorization: Bearer $TOKEN"

# Test follow-up-prospects
curl http://localhost:8000/api/v1/inmail/follow-up-prospects \
  -H "Authorization: Bearer $TOKEN"

# Test rejected-prospects
curl http://localhost:8000/api/v1/inmail/rejected-prospects \
  -H "Authorization: Bearer $TOKEN"
```

## 📋 All Available Endpoints

### Original InMail Endpoints
- ✅ `GET /api/v1/inmail/stats` - Dashboard statistics
- ✅ `GET /api/v1/inmail/pending-generation` - Prospects needing InMail generation
- ✅ `GET /api/v1/inmail/to-review` - InMails ready for review
- ✅ `GET /api/v1/inmail/ready-to-send` - InMails approved and ready
- ✅ `GET /api/v1/inmail/needing-followup` - InMails needing follow-up
- ✅ `POST /api/v1/inmail/generate/:prospectId` - Generate InMail for prospect
- ✅ `POST /api/v1/inmail/generate-batch` - Batch generate InMails
- ✅ `POST /api/v1/inmail/approve/:prospectId` - Approve InMail
- ✅ `PUT /api/v1/inmail/update/:prospectId` - Update InMail content
- ✅ `POST /api/v1/inmail/send/:prospectId` - Send single InMail
- ✅ `POST /api/v1/inmail/send-batch` - Batch send InMails
- ✅ `POST /api/v1/inmail/followup-check` - Check for follow-ups
- ✅ `POST /api/v1/inmail/send-followup/:prospectId` - Send follow-up InMail

### New Workflow Endpoints
- ✅ `POST /api/v1/inmail/detect-profile/:prospectId` - Detect profile type
- ✅ `POST /api/v1/inmail/connection/:prospectId` - Send connection request
- ✅ `GET /api/v1/inmail/workflow-stats` - Comprehensive workflow stats
- ✅ `GET /api/v1/inmail/limit/:linkedInAccountId` - Check daily limit
- ✅ `POST /api/v1/inmail/trigger-automation` - Trigger automation manually
- ✅ `POST /api/v1/inmail/reset-limits` - Reset daily limits
- ✅ `GET /api/v1/inmail/follow-up-prospects` - 7-day follow-up prospects
- ✅ `GET /api/v1/inmail/rejected-prospects` - Rejected connection prospects
- ✅ `GET /api/v1/inmail/inmail-follow-ups` - InMail follow-ups needed
- ✅ `POST /api/v1/inmail/generate-follow-up/:prospectId` - Generate follow-up InMail

## 🐛 Common Issues

### Issue 1: 404 Not Found
**Cause:** Server not restarted after adding new routes  
**Solution:** Restart the backend server

### Issue 2: 401 Unauthorized
**Cause:** Missing or invalid auth token  
**Solution:** Login and get a fresh token

### Issue 3: CORS Error (from frontend)
**Cause:** CORS not configured for localhost:3000  
**Solution:** Check CORS settings in backend

### Issue 4: Connection Refused
**Cause:** Backend server not running  
**Solution:** Start the backend server

## ✨ Quick Fix Commands

```bash
# Navigate to backend
cd backend

# Install dependencies (if needed)
npm install

# Build the project
npm run build

# Start the server
npm start

# Or for development with auto-reload
npm run dev
```

## 📊 Expected Response Format

All endpoints return JSON in this format:

```json
{
  "success": true,
  "data": {
    // Response data here
  }
}
```

Or on error:

```json
{
  "success": false,
  "error": "Error message here"
}
```

## 🎯 Next Steps

1. **Restart Backend** - Most important step!
2. **Test Routes** - Use curl commands above
3. **Check Frontend** - Refresh the InMail dashboard
4. **Monitor Logs** - Watch for any errors

---

**Note:** If you continue to see 404 errors after restarting, check:
1. Server is running on port 8000
2. No other process is using port 8000
3. Routes are properly compiled in `dist/` folder
4. No TypeScript compilation errors
