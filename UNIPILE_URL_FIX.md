# 🔧 Unipile URL Configuration Fix

## ❌ Error: "Unsupported protocol api22.unipile.com:"

This error occurs when the `UNIPILE_DSN` environment variable is missing the `https://` protocol.

---

## ✅ Solution

### Update your `.env` file:

**❌ WRONG:**
```env
UNIPILE_DSN=api22.unipile.com:15225
```

**✅ CORRECT:**
```env
UNIPILE_DSN=https://api22.unipile.com:15225
```

---

## 📝 Complete Unipile Configuration

Make sure your `.env` file has:

```env
# Unipile (LinkedIn Integration)
UNIPILE_DSN=https://api22.unipile.com:15225
UNIPILE_ACCESS_TOKEN=ovxqo8Dx.Bik2BoQGYWYXzUJGV9wLiOa96cF9JO9vdIColvD6w44=
UNIPILE_WEBHOOK_URL=http://localhost:8000/api/v1/webhooks/unipile
UNIPILE_TIMEOUT=30000
UNIPILE_RETRY_ATTEMPTS=3

# For production:
# UNIPILE_DSN=https://api22.unipile.com:15225
# UNIPILE_WEBHOOK_URL=https://yourdomain.com/api/v1/webhooks/unipile
```

---

## 🔍 How to Find Your Unipile DSN

1. Log in to your Unipile dashboard
2. Go to Settings → API
3. Find your API endpoint URL
4. It should look like: `https://apiXX.unipile.com:XXXXX`
5. Copy the **full URL including `https://`**

---

## ✅ Verification

After updating `.env`, restart your server:

```bash
# Stop the server (Ctrl+C)
# Then restart
npm run dev
```

Test the endpoint:

```bash
curl -X POST http://localhost:8000/api/v1/unipile/auth/linkedin \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"type":"create"}'
```

You should now get a successful response with the auth URL!

---

## 🛡️ Auto-Fix (Implemented)

The code now automatically adds `https://` if it's missing, but it's better to set it correctly in `.env`:

```typescript
// The service now handles missing protocol:
if (!apiUrl.startsWith("http://") && !apiUrl.startsWith("https://")) {
  apiUrl = `https://${apiUrl}`;
}
```

---

## 📚 Related

- Full setup: `LINKEDIN_AUTH_SETUP.md`
- Testing guide: `TEST_LINKEDIN_AUTH.md`
- Implementation: `LINKEDIN_AUTH_README.md`
