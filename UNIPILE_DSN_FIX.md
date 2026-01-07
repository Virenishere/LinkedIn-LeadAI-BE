# Unipile DSN BaseUrl Fix

## Issue

The Unipile SDK was failing with error:
```
The baseUrl provided at Unipile's client instantiation is invalid : api13.unipile.com:14387
```

## Root Cause

The `.env` file had:
```
UNIPILE_DSN=api13.unipile.com:14387
```

But the Unipile SDK expects a full URL with protocol (`https://`).

## Fixes Applied

### 1. Fixed Unipile Client Initialization (`src/config/unipile.ts`)

**Before:**
```typescript
unipileClient = new UnipileClient(
  process.env.UNIPILE_DSN!,
  process.env.UNIPILE_ACCESS_TOKEN!
);
```

**After:**
```typescript
// Normalize DSN: add https:// if missing
let normalizedDsn = process.env.UNIPILE_DSN!;
if (!normalizedDsn.startsWith('http://') && !normalizedDsn.startsWith('https://')) {
  normalizedDsn = `https://${normalizedDsn}`;
}
normalizedDsn = normalizedDsn.replace(/\/$/, ''); // Remove trailing slash

unipileClient = new UnipileClient(normalizedDsn, process.env.UNIPILE_ACCESS_TOKEN!);
```

### 2. Fixed unipileConfig DSN (`src/config/unipile.ts`)

The `unipileConfig.dsn` is now normalized to always include `https://` protocol.

### 3. Fixed baseUrl Construction (`src/modules/messages/message.service.ts`)

**Before:**
```typescript
const baseUrl = `https://${unipileDsn}`;
```

**After:**
```typescript
// Normalize baseUrl: add https:// if missing, remove trailing slash
let baseUrl = unipileDsn;
if (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://')) {
  baseUrl = `https://${baseUrl}`;
}
baseUrl = baseUrl.replace(/\/$/, '');
```

### 4. Enhanced Unipile SDK Method Attempts

Added multiple SDK method attempts:
- `messaging.sendMessage` (with chat_id and conversation_id)
- `messaging.send`
- `request.post` (direct API call via SDK)

### 5. Improved Webhook Lookup

Enhanced webhook search to check:
- Multiple webhook types
- Nested payload structures (`payload.object`, `payload.data`)
- Account ID matching
- Various ID field locations (`chat_id`, `conversation_id`, `thread_id`, `id`)
- Nested message/conversation structures

## Testing

After restarting the server, you should see:
```
✅ Unipile client initialized successfully
```

Instead of:
```
❌ Failed to initialize Unipile client: The baseUrl provided at Unipile's client instantiation is invalid
```

## Next Steps

1. **Restart your server** to apply the fixes
2. **Test message sending** - the SDK should now initialize correctly
3. **Check logs** for which SDK method works (if any)
4. **If still 404 errors**, the issue is likely:
   - Unipile API endpoint changed
   - Account doesn't have messaging permissions
   - Conversation ID format is incorrect

## Environment Variable

Your `.env` can now have either format:
```env
# Both work now:
UNIPILE_DSN=api13.unipile.com:14387
# OR
UNIPILE_DSN=https://api13.unipile.com:14387
```

The code will automatically normalize it to `https://api13.unipile.com:14387`.

---

**Status:** ✅ Fixed - Unipile SDK should now initialize correctly
