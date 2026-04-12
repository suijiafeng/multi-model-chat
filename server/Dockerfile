# 后端（登录 + LLM 代理）镜像
# SQLite 驱动需要原生绑定。预编译包不可用时，仅在构建阶段用编译工具兜底。
FROM node:22-bookworm-slim AS deps
WORKDIR /app/server
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY server/package*.json ./
RUN npm ci --omit=dev

FROM node:22-bookworm-slim AS builder
WORKDIR /app/server
COPY server/package*.json server/tsconfig.json server/tsconfig.build.json ./
RUN npm ci --ignore-scripts
COPY server/src ./src
COPY shared /app/shared
# module: NodeNext 按最近的 package.json 决定产物格式；缺少 "type": "module" 会把 shared 编译成 CJS
RUN printf '{"type":"module"}\n' > /app/shared/package.json
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app/server
COPY server/package.json ./
COPY --from=deps /app/server/node_modules ./node_modules
COPY --from=builder /app/server/dist ./dist

# SQLite 数据目录，运行时挂载数据卷持久化
RUN mkdir -p /app/data
VOLUME /app/data

ENV NODE_ENV=production
ENV PORT=3000
ENV DB_PATH=/app/data/app.sqlite
EXPOSE 3000

CMD ["node", "dist/server/src/index.js"]
