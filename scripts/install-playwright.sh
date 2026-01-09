#!/bin/bash

# Script to install Playwright browsers
# Run this on the server if scraper is not working

echo "🎭 Installing Playwright browsers..."

# Install Playwright chromium with dependencies
npx playwright install chromium --with-deps

echo "✅ Playwright installation complete!"
echo ""
echo "If you're on a server without GUI support, make sure these packages are installed:"
echo "  apt-get install -y libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2"
echo "  apt-get install -y libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2"
echo "  apt-get install -y libgbm1 libasound2 libpango-1.0-0 libpangocairo-1.0-0 libcairo2"
echo "  apt-get install -y libatspi2.0-0 libgtk-3-0 fonts-liberation xdg-utils"

