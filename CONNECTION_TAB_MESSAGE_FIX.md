# Connection Tab Message Sending Fix

## Issue

When pressing "send" from the **connection tab** in the user dashboard, it was calling a different endpoint (`/api/v1/unipile/linkedin/message`) that used a different service (`linkedinService.sendMessage`) instead of the working endpoint (`/api/v1/messages/send`) that uses `messagesService.sendMessage`.

## Problem

- **Message Tab**: Uses `/api/v1/messages/send` → `messagesService.sendMessage` ✅ **Works**
- **Connection Tab**: Uses `/api/v1/unipile/linkedin/message` → `linkedinService.sendMessage` ❌ **Different implementation**

The connection tab was using a different service that had different error handling and endpoint logic, causing inconsistencies.

## Solution

Updated `/api/v1/unipile/linkedin/message` to use the same `messagesService.sendMessage` method that the message tab uses, ensuring both tabs work identically.

### Changes Made

**File:** `src/modules/linkedin/linkedin.controller.ts`

**Before:**
```typescript
async sendMessage(req: Request, res: Response) {
  // ... validation ...
  const result = await linkedinService.sendMessage({
    tenantId: user.tenantId,
    conversationId,
    text,
  });
  // ...
}
```

**After:**
```typescript
async sendMessage(req: Request, res: Response) {
  // Support both parameter formats for backward compatibility
  // Format 1: { conversationId, text } (old format)
  // Format 2: { chatId, message } (new format, same as /api/v1/messages/send)
  const { conversationId, chatId, text, message } = req.body;
  
  const finalChatId = chatId || conversationId;
  const finalMessage = message || text;
  
  // Use the same messagesService that /api/v1/messages/send uses
  const { messagesService } = await import('../messages/message.service.js');
  
  const result = await messagesService.sendMessage({
    tenantId: user.tenantId,
    chatId: finalChatId,
    message: finalMessage,
  });
  // ...
}
```

## Benefits

1. **Consistency**: Both tabs now use the same service and logic
2. **Backward Compatibility**: Still accepts both parameter formats:
   - `{ conversationId, text }` (old format)
   - `{ chatId, message }` (new format)
3. **Unified Error Handling**: Both endpoints now have the same error handling and retry logic
4. **Better Debugging**: Same logging and error messages across both endpoints

## API Endpoints

Both endpoints now work identically:

### `/api/v1/messages/send` (Message Tab)
```json
POST /api/v1/messages/send
{
  "chatId": "4qI0IZtWW3u_ZCERScBExQ",
  "message": "Hello!"
}
```

### `/api/v1/unipile/linkedin/message` (Connection Tab)
```json
POST /api/v1/unipile/linkedin/message
{
  "chatId": "4qI0IZtWW3u_ZCERScBExQ",  // or "conversationId"
  "message": "Hello!"                   // or "text"
}
```

Both formats are supported for backward compatibility.

## Testing

1. **Restart your server**:
   ```bash
   npm run dev
   ```

2. **Test from Message Tab**:
   - Should work as before ✅

3. **Test from Connection Tab**:
   - Should now work the same way ✅
   - Uses the same service and error handling
   - Same retry logic and endpoint attempts

## Status

✅ **Fixed** - Both tabs now use the same message sending service

---

**Last Updated:** 2026-01-06
