FROM node:20-slim AS builder
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
# OCR uses the bundled CPU backend. The optional CUDA download is unnecessary.
RUN ONNXRUNTIME_NODE_INSTALL=skip npm ci --no-audit --no-fund
COPY tsconfig.json knexfile.ts ./
COPY src ./src
RUN npm run build \
    && npm prune --omit=dev --no-audit --no-fund --ignore-scripts \
    && npm pkg set "scripts.db:migrate=knex --knexfile dist/knexfile.js migrate:latest" \
                   "scripts.db:status=knex --knexfile dist/knexfile.js migrate:list" \
    && find node_modules -type f -name '*.js.map' -delete \
    && rm -rf node_modules/onnxruntime-node/bin/napi-v6/darwin \
              node_modules/onnxruntime-node/bin/napi-v6/win32 \
              node_modules/@sap/hana-client/prebuilt/darwin* \
              node_modules/@sap/hana-client/prebuilt/nt*

FROM node:20-slim
WORKDIR /app
ENV NODE_ENV=production MALLOC_ARENA_MAX=2
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/package*.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY test/offline.cjs test/memory.cjs ./test/
COPY entrypoint.sh ./
RUN sed -i 's/\r$//' ./entrypoint.sh && chmod +x ./entrypoint.sh
EXPOSE 3000
ENTRYPOINT ["./entrypoint.sh"]
