#!/bin/bash

echo "========================================"
echo "Fixing LinkedIn Scraping Database Issue"
echo "========================================"
echo ""

echo "Step 1: Pushing schema changes to database..."
npx prisma db push --schema=src/db/prisma/schema.prisma --accept-data-loss

echo ""
echo "Step 2: Regenerating Prisma client..."
npm run prisma:generate

echo ""
echo "========================================"
echo "Done! Please restart your server."
echo "========================================"
