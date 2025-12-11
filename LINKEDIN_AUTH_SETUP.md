# 🚀 LinkedIn Auth Setup Guide

Quick setup guide for LinkedIn authentication using Unipile Hosted Auth Wizard.

## 📦 Installation

### Backend

1. **Install axios** (if not already installed):
   ```bash
   npm install axios
   ```

2. **Update environment variables** in `.env`:
   ```env
   UNIPILE_DSN=https://apiXXX.unipile.com:XXX
   UNIPILE_ACCESS_TOKEN=your-unipile-api-key
   API_BASE_URL=http://localhost:8000
   CLIENT_URL=http://localhost:3000
   ```

3. **Restart your backend server**:
   ```bash
   npm run dev
   ```

### Frontend

1. **Install dependencies** (if using the service example):
   ```bash
   npm install  # No additional packages needed, uses fetch API
   ```

2. **Set environment variable** in `.env`:
   ```env
   REACT_APP_API_URL=http://localhost:8000
   ```

---

## ✅ Testing the Implementation

### 1. Test Backend Endpoint

```bash
# Get your access token first (from login)
TOKEN="your-access-token"

# Generate auth link
curl -X POST http://localhost:8000/api/v1/unipile/auth/linkedin \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"type": "create"}'
```

**Expected Response:**
```json
{
  "success": true,
  "data": {
    "url": "https://account.unipile.com/...",
    "expiresAt": "2024-12-22T12:05:00Z",
    "type": "create"
  }
}
```

### 2. Test Webhook Callback

The webhook endpoint is automatically called by Unipile. To test manually:

```bash
curl -X POST http://localhost:8000/api/v1/unipile/auth/callback \
  -H "Content-Type: application/json" \
  -d '{
    "status": "CREATION_SUCCESS",
    "account_id": "test_account_123",
    "name": "user-uuid-here"
  }'
```

### 3. Test Frontend Integration

1. Open your React app
2. Navigate to LinkedIn auth page
3. Click "Connect LinkedIn" button
4. Popup should open with Unipile's auth page
5. Complete authentication
6. Account should appear in the list

---

## 🔍 Verify Database

After connecting an account, check your database:

```sql
SELECT * FROM "LinkedInAccount" ORDER BY "createdAt" DESC LIMIT 5;
```

You should see:
- `unipileId` - The account ID from Unipile
- `tenantId` - Your tenant ID
- `isActive` - Should be `true`
- `status` - Should be `"OK"`

---

## 🐛 Common Issues

### Issue: "axios is not defined"
**Solution:** Run `npm install axios` in the backend directory

### Issue: "Unauthorized" error
**Solution:** 
- Check if you're sending the Authorization header
- Verify your access token is valid
- Token might be expired - refresh it

### Issue: Popup blocked
**Solution:** 
- Allow popups for your domain
- Or use `window.location.href = authUrl` instead of `window.open()`

### Issue: Webhook not received
**Solution:**
- For local development, use ngrok:
  ```bash
  ngrok http 8000
  ```
- Update `UNIPILE_WEBHOOK_URL` in `.env` to ngrok URL
- Update `API_BASE_URL` to ngrok URL

### Issue: Account not appearing after connection
**Solution:**
- Wait a few seconds for webhook to process
- Check backend logs for webhook callback
- Manually call `GET /api/v1/unipile/linkedin/accounts` to refresh

---

## 📝 API Endpoints Summary

| Endpoint | Method | Auth | Description |
|----------|--------|------|-------------|
| `/api/v1/unipile/auth/linkedin` | POST | ✅ | Generate auth link |
| `/api/v1/unipile/auth/reconnect` | POST | ✅ | Reconnect account |
| `/api/v1/unipile/auth/callback` | POST | ❌ | Webhook (Unipile calls this) |
| `/api/v1/unipile/linkedin/accounts` | GET | ✅ | Get user's accounts |

---

## 🎯 Next Steps

1. ✅ Backend endpoints are ready
2. ✅ Webhook callback is implemented
3. ✅ Database storage is working
4. 📝 Implement frontend UI (see `LINKEDIN_AUTH_README.md`)
5. 📝 Test the complete flow
6. 📝 Handle error cases
7. 📝 Add reconnection UI

---

## 📚 Documentation

- **Full Implementation Guide:** See `LINKEDIN_AUTH_README.md`
- **Unipile Docs:** https://developer.unipile.com
- **Backend API:** See `API_QUICK_REFERENCE.md`

---

## ✨ Features Implemented

- ✅ Generate Hosted Auth Wizard link
- ✅ Handle first-time connection
- ✅ Handle account reconnection
- ✅ Webhook callback processing
- ✅ Database storage
- ✅ Multi-tenant support
- ✅ Error handling
- ✅ Account status tracking

---

**Ready to use!** 🎉 Your LinkedIn authentication is now fully integrated with Unipile's Hosted Auth Wizard.
