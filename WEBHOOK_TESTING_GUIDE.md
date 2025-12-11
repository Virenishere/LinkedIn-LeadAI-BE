# 🪝 Unipile Webhook Testing Guide

This guide will help you test and debug Unipile webhooks locally and in production.

## 📋 Table of Contents

1. [Understanding Webhook Endpoint](#understanding-webhook-endpoint)
2. [Local Testing Methods](#local-testing-methods)
3. [Testing with cURL](#testing-with-curl)
4. [Testing with ngrok (Recommended)](#testing-with-ngrok-recommended)
5. [Testing with Webhook.site](#testing-with-webhooksite)
6. [Viewing Webhook Events](#viewing-webhook-events)
7. [Common Webhook Event Types](#common-webhook-event-types)
8. [Troubleshooting](#troubleshooting)

---

## Understanding Webhook Endpoint

Your webhook endpoint is located at:
```
POST /api/v1/webhooks/unipile
```

**Full URL examples:**
- Local: `http://localhost:8000/api/v1/webhooks/unipile`
- Production: `https://yourdomain.com/api/v1/webhooks/unipile`

**Important Notes:**
- ✅ No authentication required (public endpoint)
- ✅ Accepts JSON payloads
- ✅ Stores all events in database (`WebhookEvent` table)
- ✅ Returns 200 status even on errors (to prevent Unipile retries)

---

## Local Testing Methods

### Method 1: Testing with cURL (Quick Test)

Test your webhook endpoint directly using cURL:

```bash
# Test MESSAGE_RECEIVED event
curl -X POST http://localhost:8000/api/v1/webhooks/unipile \
  -H "Content-Type: application/json" \
  -d '{
    "type": "MESSAGE_RECEIVED",
    "account_id": "test_account_123",
    "provider": "linkedin",
    "object": {
      "message_id": "msg_123",
      "thread_id": "thread_456",
      "sender": {
        "linkedin_id": "test_user",
        "profile_url": "https://linkedin.com/in/test"
      },
      "content": "Hello, I am interested!",
      "timestamp": "2024-01-15T10:30:00Z"
    }
  }'
```

```bash
# Test CONNECTION_ACCEPTED event
curl -X POST http://localhost:8000/api/v1/webhooks/unipile \
  -H "Content-Type: application/json" \
  -d '{
    "type": "CONNECTION_ACCEPTED",
    "account_id": "test_account_123",
    "provider": "linkedin",
    "object": {
      "linkedin_id": "test_user",
      "profile_url": "https://linkedin.com/in/test",
      "public_identifier": "test-user"
    }
  }'
```

```bash
# Test ACCOUNT_STATUS_CHANGED event
curl -X POST http://localhost:8000/api/v1/webhooks/unipile \
  -H "Content-Type: application/json" \
  -d '{
    "type": "ACCOUNT_STATUS_CHANGED",
    "account_id": "test_account_123",
    "provider": "linkedin",
    "object": {
      "status": "OK"
    }
  }'
```

**Expected Response:**
```json
{
  "success": true,
  "eventId": "uuid-here",
  "message": "Webhook received"
}
```

---

### Method 2: Testing with ngrok (Recommended for Real Webhooks)

ngrok creates a public URL that tunnels to your local server, allowing Unipile to send real webhooks to your local development environment.

#### Step 1: Install ngrok

```bash
# Download from https://ngrok.com/download
# Or use package manager:
npm install -g ngrok
# OR
brew install ngrok  # macOS
```

#### Step 2: Start Your Server

```bash
npm run dev
# Server should be running on http://localhost:8000
```

#### Step 3: Start ngrok Tunnel

```bash
ngrok http 8000
```

You'll see output like:
```
Forwarding  https://abc123.ngrok.io -> http://localhost:8000
```

#### Step 4: Configure Unipile Webhook URL

1. Copy the ngrok HTTPS URL: `https://abc123.ngrok.io`
2. Configure in Unipile dashboard:
   - Webhook URL: `https://abc123.ngrok.io/api/v1/webhooks/unipile`
3. Or update your `.env`:
   ```env
   UNIPILE_WEBHOOK_URL=https://abc123.ngrok.io/api/v1/webhooks/unipile
   ```

#### Step 5: Test Real Webhooks

Now when Unipile sends webhooks, they'll reach your local server through ngrok!

**Note:** Free ngrok URLs change each time you restart. For stable testing, consider:
- ngrok paid plan (static domain)
- Or update Unipile webhook URL each time

---

### Method 3: Testing with Webhook.site

Webhook.site is a free service that gives you a unique URL to receive webhooks and inspect them.

#### Step 1: Get Your Webhook.site URL

1. Go to https://webhook.site
2. Copy your unique URL (e.g., `https://webhook.site/unique-id-123`)

#### Step 2: Forward to Your Local Server

You can use webhook.site to inspect the payload, then manually forward it:

```bash
# After inspecting on webhook.site, forward to your local server
curl -X POST http://localhost:8000/api/v1/webhooks/unipile \
  -H "Content-Type: application/json" \
  -d '<paste-json-from-webhook-site>'
```

Or use webhook.site's "Forward to" feature to automatically forward to your local server.

---

## Viewing Webhook Events

### Option 1: Using Debug Endpoint (Recommended)

Your server has a debug endpoint to view recent webhooks:

```bash
# View last 10 webhooks
curl http://localhost:8000/api/v1/webhooks/debug

# View last 20 webhooks
curl http://localhost:8000/api/v1/webhooks/debug?limit=20

# View only Unipile webhooks
curl http://localhost:8000/api/v1/webhooks/debug?source=UNIPILE

# View only Stripe webhooks
curl http://localhost:8000/api/v1/webhooks/debug?source=STRIPE
```

**Response:**
```json
{
  "success": true,
  "count": 5,
  "webhooks": [
    {
      "id": "uuid",
      "source": "UNIPILE",
      "type": "MESSAGE_RECEIVED",
      "payload": { ... },
      "processed": true,
      "processedAt": "2024-01-15T10:30:00Z",
      "errorMessage": null,
      "createdAt": "2024-01-15T10:30:00Z"
    }
  ]
}
```

### Option 2: Check Server Logs

Your server logs all webhook events with full JSON payload:

```bash
# Watch logs in real-time
npm run dev

# Look for:
[Unipile Webhook] Full payload: { ... }
[Unipile Webhook] Received event: { type: '...', accountId: '...' }
```

### Option 3: Query Database Directly

```bash
# Using Prisma Studio
npm run prisma:studio

# Navigate to WebhookEvent table to see all stored webhooks
```

Or using SQL:
```sql
SELECT * FROM "WebhookEvent" 
WHERE source = 'UNIPILE' 
ORDER BY "createdAt" DESC 
LIMIT 10;
```

---

## Common Webhook Event Types

### 1. MESSAGE_RECEIVED
Triggered when a prospect replies to your message.

**Example Payload:**
```json
{
  "type": "MESSAGE_RECEIVED",
  "account_id": "unipile_account_id",
  "provider": "linkedin",
  "object": {
    "message_id": "msg_123",
    "thread_id": "thread_456",
    "sender": {
      "linkedin_id": "user_123",
      "profile_url": "https://linkedin.com/in/user"
    },
    "content": "Thanks for reaching out!",
    "timestamp": "2024-01-15T10:30:00Z"
  }
}
```

### 2. CONNECTION_ACCEPTED
Triggered when a prospect accepts your connection request.

**Example Payload:**
```json
{
  "type": "CONNECTION_ACCEPTED",
  "account_id": "unipile_account_id",
  "provider": "linkedin",
  "object": {
    "linkedin_id": "user_123",
    "profile_url": "https://linkedin.com/in/user",
    "public_identifier": "user-name"
  }
}
```

### 3. ACCOUNT_STATUS_CHANGED
Triggered when LinkedIn account status changes (e.g., banned, restricted).

**Example Payload:**
```json
{
  "type": "ACCOUNT_STATUS_CHANGED",
  "account_id": "unipile_account_id",
  "provider": "linkedin",
  "object": {
    "status": "OK"  // or "BANNED", "RESTRICTED", etc.
  }
}
```

### 4. MESSAGE_SENT
Confirmation that a message was successfully sent.

**Example Payload:**
```json
{
  "type": "MESSAGE_SENT",
  "account_id": "unipile_account_id",
  "provider": "linkedin",
  "object": {
    "message_id": "msg_123",
    "id": "msg_123",
    "status": "sent"
  }
}
```

---

## Troubleshooting

### Issue: Webhook not receiving events

**Checklist:**
1. ✅ Server is running: `npm run dev`
2. ✅ Endpoint is accessible: `curl http://localhost:8000/api/v1/webhooks/unipile`
3. ✅ Unipile webhook URL is configured correctly
4. ✅ If using ngrok, tunnel is active and URL is updated in Unipile
5. ✅ Check server logs for incoming requests
6. ✅ Check database for stored webhook events

### Issue: Webhook returns 404

**Solution:**
- Verify route: `/api/v1/webhooks/unipile` (not `/webhooks/unipile`)
- Check `src/routes/index.ts` has webhook routes registered
- Restart server after route changes

### Issue: Webhook payload is empty

**Solution:**
- Ensure `Content-Type: application/json` header is set
- Check Express body parser is configured (should be in `src/index.ts`)
- Verify Unipile is sending JSON, not form-data

### Issue: Webhook events not processing

**Check:**
1. View webhook in database: `GET /api/v1/webhooks/debug`
2. Check `errorMessage` field for processing errors
3. Check server logs for detailed error messages
4. Verify LinkedIn account exists in database with matching `unipileId`

### Issue: Can't see webhook JSON

**Solutions:**
1. Use debug endpoint: `GET /api/v1/webhooks/debug`
2. Check server console logs (full JSON is logged)
3. Query database directly using Prisma Studio

---

## Quick Test Script

Save this as `test-webhook.sh`:

```bash
#!/bin/bash

# Test Unipile Webhook
echo "Testing Unipile Webhook..."

curl -X POST http://localhost:8000/api/v1/webhooks/unipile \
  -H "Content-Type: application/json" \
  -d '{
    "type": "MESSAGE_RECEIVED",
    "account_id": "test_account_123",
    "provider": "linkedin",
    "object": {
      "message_id": "msg_123",
      "thread_id": "thread_456",
      "sender": {
        "linkedin_id": "test_user",
        "profile_url": "https://linkedin.com/in/test"
      },
      "content": "Test message",
      "timestamp": "'$(date -u +"%Y-%m-%dT%H:%M:%SZ")'"
    }
  }'

echo -e "\n\nChecking webhook in database..."
curl http://localhost:8000/api/v1/webhooks/debug?source=UNIPILE&limit=1
```

Make it executable and run:
```bash
chmod +x test-webhook.sh
./test-webhook.sh
```

---

## Next Steps

1. **Test locally** using cURL commands above
2. **Set up ngrok** for real webhook testing
3. **Configure Unipile** webhook URL in their dashboard
4. **Monitor webhooks** using debug endpoint
5. **Check database** for stored events

For more information, see:
- [Unipile API Documentation](https://docs.unipile.com)
- Your server logs: `npm run dev`
- Database: `npm run prisma:studio`
