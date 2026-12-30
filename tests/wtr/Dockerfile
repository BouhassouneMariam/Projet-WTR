FROM node:24-bookworm-slim
WORKDIR /app
COPY api/modules/bonus/package.json ./package.json
RUN npm install --include=dev --no-audit --no-fund
COPY db ./db
COPY api/modules ./api/modules
COPY web/features ./web/features
USER node
CMD ["node", "api/modules/bonus/tests/demo.ts"]
