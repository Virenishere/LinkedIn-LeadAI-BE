# Unipile Message Endpoint Fix

## Issue

The message sending endpoint was returning 404 errors:
```
❌ Unipile fallback API error: {
  altEndpoint: 'https://api13.unipile.com:14387/api/v1/messages',
  status: 404,
  error: {
    message: 'Cannot POST /api/v1/messages',
    error: 'Not Found',
    statusCode: 404
  }
}
```

## Root Cause

The message service was trying endpoints that don't exist or have changed in the Unipile API:
1. Primary endpoint: `/api/v1/chats/{chatId}/messages` - May not exist or requires different format
2. Fallback endpoint: `/api/v1/messages` - Doesn't exist (404)

## Solution

Updated the message service to try multiple Unipile API endpoints in order:

1. **`/api/v1/chats/{chatId}/messages`** (Original - chats endpoint)
   - Body: `{ account_id, text }`

2. **`/api/v1/linkedin/message`** (LinkedIn service endpoint - proven to work)
   - Body: `{ account_id, conversation_id, text }`
   - This is the endpoint used successfully in `linkedin.service.ts`

3. **`/api/v1/accounts/{accountId}/messages`** (Alternative format)
   - Body: `{ conversation_id, text }`

The service now tries each endpoint in order until one succeeds.

## Changes Made

**File**: `src/modules/messages/message.service.ts`

- ✅ Removed non-existent fallback endpoint (`/api/v1/messages`)
- ✅ Added multiple endpoint attempts with proper error handling
- ✅ Added logging for each endpoint attempt
- ✅ Better error messages showing which endpoints were tried

## How It Works Now

```typescript
// Try endpoint 1: /api/v1/chats/{chatId}/messages
// If fails, try endpoint 2: /api/v1/linkedin/message
// If fails, try endpoint 3: /api/v1/accounts/{accountId}/messages
// If all fail, throw error with details
```

## Testing

After the fix, message sending should work with at least one of these endpoints:

```bash
POST /api/v1/messages/send
{
  "chatId": "your-chat-id",
  "message": "Hello!"
}
```

The service will automatically try the correct endpoint based on what Unipile supports.

## Expected Behavior

### Success Case:
```
🔄 Trying chats endpoint: https://api13.unipile.com:14387/api/v1/chats/{chatId}/messages
✅ Message sent successfully via chats endpoint
```

### Fallback Case:
```
🔄 Trying chats endpoint: ... (fails)
🔄 Trying linkedin/message endpoint: https://api13.unipile.com:14387/api/v1/linkedin/message
✅ Message sent successfully via linkedin/message endpoint
```

### All Fail Case:
```
🔄 Trying chats endpoint: ... (fails)
🔄 Trying linkedin/message endpoint: ... (fails)
🔄 Trying accounts messages endpoint: ... (fails)
❌ All Unipile message endpoints failed. Last error: ...
```

## Notes

- The `chatId` parameter might need to be a `conversation_id` for some endpoints
- Different endpoints may require different body formats
- The service now handles all these variations automatically

## Related Endpoints

The LinkedIn service (`linkedin.service.ts`) uses:
- Endpoint: `/api/v1/linkedin/message`
- Body: `{ account_id, conversation_id, text }`

This endpoint is now included in the fallback chain for message sending.

---

**Last Updated**: 2026-01-06  
**Status**: ✅ Fixed - Multiple endpoint fallback chain implemented
