FROM node:20-slim

WORKDIR /app

# Install dependencies (npm ci when package-lock.json is present)
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

# Copy application source and initial state/cache data
COPY . .

# Preserve repo data as seed-data so an empty mounted volume initializes cleanly on first boot
RUN mkdir -p /app/seed-data && cp -a /app/data/. /app/seed-data/

# Build frontend (dist/) and bundle production server (dist/server.js)
RUN npm run build && npm prune --omit=dev

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "start"]
