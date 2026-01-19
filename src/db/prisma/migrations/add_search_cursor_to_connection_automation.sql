-- Add searchCursor field to ConnectionAutomation table
-- This field enables cursor-based pagination for LinkedIn search, which is more reliable than offset-based pagination

ALTER TABLE "ConnectionAutomation" 
ADD COLUMN IF NOT EXISTS "searchCursor" TEXT;

-- Add comment
COMMENT ON COLUMN "ConnectionAutomation"."searchCursor" IS 'Cursor for LinkedIn search pagination (more reliable than offset, avoids duplicate results)';

