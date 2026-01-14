# Detailed Code Changes - Line by Line

## File 1: `src/services/connection-message-automation.service.ts`

### Change 1: Lines ~108-111 (handleConnectionAccepted method)
**BEFORE:**
```typescript
if (!finalConversationId) {
  console.warn(`[Message Automation] No conversation_id found, will retry later`);
  // Store the message for later sending
  await prisma.prospect.update({
    where: { id: data.prospectId },
    data: {
      aiGeneratedMessage: aiMessage,
      profileAnalysis: profileAnalysis as any,
    },
  });
  return { success: false, reason: 'No conversation_id found', retry: true };
}
```

**AFTER:**
```typescript
if (!finalConversationId) {
  console.warn(`[Message Automation] No conversation_id found, will retry later`);
  // Will retry later when conversation_id is available
  return { success: false, reason: 'No conversation_id found', retry: true };
}
```

**Reason:** Fields `aiGeneratedMessage` and `profileAnalysis` don't exist in the Prospect schema.

---

### Change 2: Lines ~136-143 (handleConnectionAccepted method - success path)
**BEFORE:**
```typescript
await prisma.prospect.update({
  where: { id: data.prospectId },
  data: {
    messagesSentCount: 1,
    lastMessageSentAt: new Date(),
    aiGeneratedMessage: aiMessage,
    profileAnalysis: profileAnalysis as any,
    followUpStage: 'MESSAGE_1_SENT',
    nextFollowUpAt: message2Date,
  },
});
```

**AFTER:**
```typescript
await prisma.prospect.update({
  where: { id: data.prospectId },
  data: {
    messagesSentCount: 1,
    lastMessageSentAt: new Date(),
    followUpStage: 'MESSAGE_1_SENT',
    nextFollowUpAt: message2Date,
  },
});
```

**Reason:** Removed non-existent fields `aiGeneratedMessage` and `profileAnalysis`.

---

### Change 3: Lines ~156-161 (handleConnectionAccepted method - error handling)
**BEFORE:**
```typescript
console.error(`[Message Automation] ❌ Failed to send Message 1:`, error.message);
console.error(`[Message Automation] Error stack:`, error.stack);

// Store message for retry later
try {
  await prisma.prospect.update({
    where: { id: data.prospectId },
    data: {
      aiGeneratedMessage: aiMessage,
      profileAnalysis: profileAnalysis as any,
      // Mark that we tried but failed - cron will retry
    },
  });
  console.log(`[Message Automation] Stored message for retry`);
} catch (updateError: any) {
  console.error(`[Message Automation] Failed to update prospect for retry:`, updateError.message);
}

// Don't throw - let cron job retry later
return { 
  success: false, 
  reason: `Failed to send: ${error.message}`, 
  retry: true,
  error: error.message,
};
```

**AFTER:**
```typescript
console.error(`[Message Automation] ❌ Failed to send Message 1:`, error.message);
console.error(`[Message Automation] Error stack:`, error.stack);

// Message will be regenerated on retry by cron job
console.log(`[Message Automation] Will retry sending message later`);

// Don't throw - let cron job retry later
return { 
  success: false, 
  reason: `Failed to send: ${error.message}`, 
  retry: true,
  error: error.message,
};
```

**Reason:** Removed attempt to save non-existent fields on error.

---

### Change 4: Lines ~193-208 (handleMessageReceived method)
**BEFORE:**
```typescript
// Update prospect as replied
await prisma.prospect.update({
  where: { id: data.prospectId },
  data: {
    hasReplied: true,
    messagesReceivedCount: (prospect.messagesReceivedCount || 0) + 1,
    lastMessageReceivedAt: new Date(),
    followUpStage: 'REPLIED',
  },
});

// Generate prompt-based response
const responseMessage = await this.generateResponseMessage(
  prospect,
  data.messageContent,
  prospect.profileAnalysis as any
);
```

**AFTER:**
```typescript
// Update prospect as replied
await prisma.prospect.update({
  where: { id: data.prospectId },
  data: {
    hasReplied: true,
    messagesReceivedCount: (prospect.messagesReceivedCount || 0) + 1,
    lastContactedByProspectAt: new Date(),
    followUpStage: 'REPLIED',
  },
});

// Generate profile analysis for context
const profileAnalysis = await this.analyzeProfile(prospect);

// Generate prompt-based response
const responseMessage = await this.generateResponseMessage(
  prospect,
  data.messageContent,
  profileAnalysis
);
```

**Reason:** 
1. Changed `lastMessageReceivedAt` to existing field `lastContactedByProspectAt`
2. Generate fresh profile analysis instead of reading from non-existent field

---

### Change 5: Lines ~297-309 (processFollowUp method)
**BEFORE:**
```typescript
delayDays = Math.round(ltfuCalc.delayMs / (24 * 60 * 60 * 1000));
}

// Generate follow-up message
const followUpMessage = await this.generateFollowUpMessage(
  prospect,
  nextStage,
  prospect.profileAnalysis as any
);

// Find conversation_id
let conversationId = await this.findConversationId(
```

**AFTER:**
```typescript
delayDays = Math.round(ltfuCalc.delayMs / (24 * 60 * 60 * 1000));
}

// Generate profile analysis for context
const profileAnalysis = await this.analyzeProfile(prospect);

// Generate follow-up message
const followUpMessage = await this.generateFollowUpMessage(
  prospect,
  nextStage,
  profileAnalysis
);

// Find conversation_id
let conversationId = await this.findConversationId(
```

**Reason:** Generate fresh profile analysis instead of reading from non-existent field.

---

### Change 6: Lines ~338-343 (processFollowUp method - no conversation_id case)
**BEFORE:**
```typescript
if (!conversationId) {
  console.warn(`[Message Automation] No conversation_id found for follow-up`);
  // Store message for retry
  await prisma.prospect.update({
    where: { id: data.prospectId },
    data: {
      aiGeneratedMessage: followUpMessage,
    },
  }).catch(() => {});
  return { success: false, reason: 'No conversation_id found', retry: true };
}
```

**AFTER:**
```typescript
if (!conversationId) {
  console.warn(`[Message Automation] No conversation_id found for follow-up`);
  // Will retry later when conversation_id is available
  return { success: false, reason: 'No conversation_id found', retry: true };
}
```

**Reason:** Removed attempt to save non-existent field `aiGeneratedMessage`.

---

## File 2: `src/modules/messages/message-tracking.controller.ts`

### Change 1: Lines ~67-90 (getMessageTracking function - select statement)
**BEFORE:**
```typescript
select: {
  id: true,
  fullName: true,
  firstName: true,
  lastName: true,
  company: true,
  position: true,
  headline: true,
  avatarUrl: true,
  linkedInUrl: true,
  status: true,
  leadStatus: true,
  followUpStage: true,
  messagesSentCount: true,
  messagesReceivedCount: true,
  hasReplied: true,
  lastMessageSentAt: true,
  lastMessageReceivedAt: true,
  nextFollowUpAt: true,
  connectionAcceptedAt: true,
  pausedAutomation: true,
  reviewRequired: true,
  aiGeneratedMessage: true,
  createdAt: true,
},
```

**AFTER:**
```typescript
select: {
  id: true,
  fullName: true,
  firstName: true,
  lastName: true,
  company: true,
  position: true,
  headline: true,
  avatarUrl: true,
  linkedInUrl: true,
  status: true,
  leadStatus: true,
  followUpStage: true,
  messagesSentCount: true,
  messagesReceivedCount: true,
  hasReplied: true,
  lastMessageSentAt: true,
  nextFollowUpAt: true,
  connectionAcceptedAt: true,
  pausedAutomation: true,
  reviewRequired: true,
  createdAt: true,
},
```

**Reason:** Removed non-existent fields `lastMessageReceivedAt` and `aiGeneratedMessage`.

---

### Change 2: Lines ~362-368 (timeline building in getProspectTimeline)
**BEFORE:**
```typescript
// Add message received events
if (prospect.lastMessageReceivedAt) {
  timeline.push({
    type: 'MESSAGE_RECEIVED',
    timestamp: prospect.lastMessageReceivedAt,
    message: 'Response received',
  });
}
```

**AFTER:**
```typescript
// Add message received events
if (prospect.lastContactedByProspectAt) {
  timeline.push({
    type: 'MESSAGE_RECEIVED',
    timestamp: prospect.lastContactedByProspectAt,
    message: 'Response received',
  });
}
```

**Reason:** Changed to use existing field `lastContactedByProspectAt`.

---

## Summary of Changes

### Removed Fields (Don't exist in schema):
1. ❌ `aiGeneratedMessage` - 5 removals
2. ❌ `profileAnalysis` - 4 removals  
3. ❌ `lastMessageReceivedAt` - 3 replacements

### Added Code:
1. ✅ Fresh profile analysis generation (2 locations)
2. ✅ Better error handling messages

### Changed Fields:
1. 🔄 `lastMessageReceivedAt` → `lastContactedByProspectAt` (2 locations)

### Total Lines Changed: ~50 lines across 2 files

---

## Verification Commands

```bash
# Verify no references to removed fields:
grep -n "aiGeneratedMessage" src/services/connection-message-automation.service.ts
grep -n "aiGeneratedMessage" src/modules/messages/message-tracking.controller.ts
grep -n "lastMessageReceivedAt" src/services/connection-message-automation.service.ts
grep -n "lastMessageReceivedAt" src/modules/messages/message-tracking.controller.ts
grep -n "prospect\.profileAnalysis" src/services/connection-message-automation.service.ts

# All should return: (no matches)
```

---

## Testing These Changes

Each change can be tested:

1. **Change 1-3**: Test connection message flow → Should not crash
2. **Change 4**: Test prospect reply → Should generate response correctly
3. **Change 5-6**: Test follow-up messages → Should send without errors
4. **File 2 Changes**: Test message tracking API → Should return data without errors

---

**Last Updated**: January 14, 2026  
**Files Modified**: 2  
**Lines Changed**: ~50  
**Migration Required**: No  
**Breaking Changes**: No
