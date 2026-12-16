FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages ./packages
COPY vite.config.ts tsconfig.json tsconfig.app.json tsconfig.node.json index.html ./
COPY public ./public
COPY src ./src

ARG VITE_MAPTILER_API_KEY=
ARG VITE_API_BASE_URL=
ENV VITE_MAPTILER_API_KEY=${VITE_MAPTILER_API_KEY}
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}

RUN npm install --include=dev --no-audit --no-fund && npm run build

WORKDIR /app/apps/api
COPY apps/api/package.json apps/api/package-lock.json apps/api/nest-cli.json apps/api/tsconfig.json ./
COPY apps/api/src ./src

RUN npm install --include=dev --no-audit --no-fund && npm run build

FROM node:22-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4000

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=builder /app/apps/api/dist ./apps/api/dist

EXPOSE 4000

CMD ["node", "apps/api/dist/apps/api/src/main.js"]
