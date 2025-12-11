# 🚀 Quick Start: Testing Unipile Webhooks

## ⚡ Fastest Way to Test

### 1. Start Your Server
```bash
npm run dev
```

### 2. Test with cURL (Copy & Paste)
```bash
curl -X POST http://localhost:8000/api/v1/webhooks/unipile \
  -H "Content-Type: application/json" \
  -d '{
    "type": "MESSAGE_RECEIVED",
    "account_id": "test_123",
    "provider": "linkedin",
    "object": {
      "message_id": "msg_123",
      "thread_id": "thread_456",
      "sender": {
        "linkedin_id": "test_user",
        "profile_url": "https://linkedin.com/in/test"
      },
      "content": "Test message"
    }
  }'
```

### 3. View the Webhook JSON
```bash
# View last 5 webhooks
curl http://localhost:8000/api/v1/webhooks/debug?limit=5
```

## 📋 What You'll See

**In Server Logs:**
```
[Unipile Webhook] Full payload: { ...full JSON... }
[Unipile Webhook] Received event: { type: 'MESSAGE_RECEIVED', ... }
```

**In Database:**
- All webhooks are stored in `WebhookEvent` table
- View with: `npm run prisma:studio`

**Via Debug Endpoint:**
```json
{
  "success": true,
  "count": 1,
  "webhooks": [
    {
      "id": "uuid",
      "source": "UNIPILE",
      "type": "MESSAGE_RECEIVED",
      "payload": { ...full JSON... },
      "processed": true
    }
  ]
}
```

## 🧪 Test Scripts

**Bash Script:**
```bash
./scripts/test-webhook.sh
```

**Node.js Script:**
```bash
node scripts/test-webhook.js
```

## 🌐 Testing Real Webhooks from Unipile

### Using ngrok:

1. **Install ngrok:**
   ```bash
   npm install -g ngrok
   # OR download from https://ngrok.com
   ```

2. **Start ngrok:**
   ```bash
   ngrok http 8000
   ```

3. **Copy the HTTPS URL** (e.g., `https://abc123.ngrok.io`)

4. **Configure in Unipile Dashboard:**
   - Webhook URL: `https://abc123.ngrok.io/api/v1/webhooks/unipile`

5. **Test!** Real webhooks from Unipile will now reach your local server.

## 📖 Full Guide

See `WEBHOOK_TESTING_GUIDE.md` for:
- Detailed testing methods
- All webhook event types
- Troubleshooting guide
- Production setup

## 🔍 Debug Endpoints

| Endpoint | Description |
|----------|-------------|
| `GET /api/v1/webhooks/debug` | View all webhooks |
| `GET /api/v1/webhooks/debug?source=UNIPILE` | Only Unipile webhooks |
| `GET /api/v1/webhooks/debug?limit=20` | Limit results |

## ✅ Checklist

- [ ] Server running (`npm run dev`)
- [ ] Tested with cURL
- [ ] Viewed webhook via debug endpoint
- [ ] Checked server logs for JSON
- [ ] (Optional) Set up ngrok for real webhooks

---

**Need Help?** Check `WEBHOOK_TESTING_GUIDE.md` for detailed instructions!
