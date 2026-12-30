FROM node:24-bookworm-slim
WORKDIR /app/api
COPY api/package.json api/package-lock.json ./
RUN npm ci --include=dev --no-audit --no-fund
COPY api/tsconfig.json ./
COPY api/modules ./modules
COPY db /app/db
COPY web/features /app/web/features
USER node
CMD ["node", "modules/bonus/tests/demo.ts"]
