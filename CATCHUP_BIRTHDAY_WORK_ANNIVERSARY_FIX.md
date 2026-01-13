# Catchup Birthday & Work Anniversary Fix

## Problem
The catchup scraper was detecting all celebrations (birthdays and work anniversaries) but marking **everything as "WORK_ANNIVERSARY"** in the database, even though birthdays were visible on the page.

## Root Cause
Three places in the code were hardcoding `anniversaryType: 'WORK_ANNIVERSARY'`:
1. **API response processor** (line 368)
2. **DOM scraper main loop** (line 629)
3. **Fallback DOM scanner** (line 722)

## Solution
Updated all three locations to:
1. **Detect the celebration type** by checking text content for keywords:
   - **Birthday indicators**: `"birthday"`, `"happy birthday"`, `"celebrate...birthday"`
   - **Work anniversary indicators**: `"work anniversary"`, `"completed...year"`, `"anniversary...at"`
2. **Set `anniversaryType`** dynamically based on detected keywords
3. **Log the correct type** in console messages

## Files Changed

### Backend
**`src/modules/linkedin/catchup-scraper.service.ts`**
- Updated `maybeAddAnniversaryFromObject()` (API processor):
  - Added detection for `MEMBER_BIRTHDAY` update type
  - Added text-based birthday detection in headline/JSON
  - Sets `anniversaryType = 'BIRTHDAY'` or `'WORK_ANNIVERSARY'`
- Updated DOM scraper selector loop:
  - Added keyword detection in card text
  - Sets `anniversaryType` based on content
- Updated fallback DOM scanner:
  - Same keyword detection logic
  - Logs correct type

### Frontend
**`src/app/user/linkedin/catchup/page.tsx`**
- Updated card display to show:
  - 🎂 Birthday (for birthdays)
  - 💼 Work Anniversary - X years (for work anniversaries)
  - 🎉 Anniversary (fallback)
- Updated default wish message:
  - Birthday: "Happy Birthday [Name]! 🎂 Wishing you a wonderful day..."
  - Work Anniversary: "Congratulations on your X year work anniversary at [Company]! 🎉"

## Detection Logic

### Birthday Detection
Card text contains:
- `"birthday"`
- `"happy birthday"`
- `"celebrate" + "birthday"`
- API updateType: `MEMBER_BIRTHDAY`

### Work Anniversary Detection
Card text contains:
- `"work anniversary"`
- `"completed" + "year"`
- `"anniversary" + "at"`
- API updateType: `CONNECTION_ANNIVERSARY`

## Testing
1. Run `POST /api/v1/unipile/linkedin/catchup/scrape`
2. Check logs for correct type detection:
   ```
   ✅ [API] Found birthday: John Doe
   ✅ Found DOM work anniversary: Jane Smith - 5 years
   ```
3. View catchup page - should show correct icons and labels
4. Click "Wish" - should show appropriate default message

## Future Improvements
- Add education milestones (graduations)
- Add job changes/promotions
- Add custom celebration types
- Improve date extraction for precise anniversary dates
