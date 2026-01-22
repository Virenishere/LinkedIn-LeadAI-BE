# Use Debian-based Node image (best for Playwright)
FROM node:20-bookworm

# Set working directory
WORKDIR /app

# Copy package files
COPY package*.json ./

# Install node dependencies
RUN npm ci

# 🔥 Install Playwright Chromium + required system deps
RUN npx playwright install chromium --with-deps

# Copy full source code
COPY . .

# Accept DATABASE_URL as build argument (dummy URL for build, not used for actual connection)
ARG DATABASE_URL=postgresql://dummy:dummy@localhost:5432/dummy
ENV DATABASE_URL=${DATABASE_URL}

# Generate Prisma client
RUN npm run prisma:generate

# Build application
RUN npm run build:skip-prisma || npm run build

# Expose backend port
EXPOSE 8000

# Production environment
ENV NODE_ENV=production

# 🔥 CRITICAL: tell Playwright to use installed browsers
ENV PLAYWRIGHT_BROWSERS_PATH=0

# Start backend
CMD ["npm", "start"]
