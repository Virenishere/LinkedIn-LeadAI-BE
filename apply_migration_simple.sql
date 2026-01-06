-- Simple migration script - Copy and paste this into your database client

-- Step 1: Add the column (if it doesn't exist)
DO $$ 
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'LinkedInCookies' 
        AND column_name = 'linkedInAccountId'
    ) THEN
        ALTER TABLE "LinkedInCookies" ADD COLUMN "linkedInAccountId" TEXT NOT NULL DEFAULT '';
        RAISE NOTICE 'Column linkedInAccountId added';
    ELSE
        RAISE NOTICE 'Column linkedInAccountId already exists';
    END IF;
END $$;

-- Step 2: Create index (if it doesn't exist)
CREATE INDEX IF NOT EXISTS "LinkedInCookies_linkedInAccountId_idx" 
ON "LinkedInCookies"("linkedInAccountId");

-- Step 3: Verify
SELECT 
    column_name, 
    data_type, 
    is_nullable,
    column_default
FROM information_schema.columns 
WHERE table_name = 'LinkedInCookies' 
AND column_name = 'linkedInAccountId';

-- Expected result:
-- column_name: linkedInAccountId
-- data_type: text
-- is_nullable: NO
-- column_default: ''::text
