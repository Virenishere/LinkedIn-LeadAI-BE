-- Add SOUL_SCAN_SENT status to ProspectStatus enum
-- This status is used to track prospects who have had a soul scan message sent to them
ALTER TYPE "ProspectStatus" ADD VALUE IF NOT EXISTS 'SOUL_SCAN_SENT';

