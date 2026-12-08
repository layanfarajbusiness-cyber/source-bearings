# Build from the repository root. This service has no public port.
FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN corepack pnpm install --frozen-lockfile
RUN corepack pnpm --filter @procli/worker... build
RUN corepack pnpm --filter @procli/worker deploy --prod /prod/worker

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /prod/worker/package.json ./package.json
COPY --from=build --chown=node:node /prod/worker/node_modules ./node_modules
COPY --from=build --chown=node:node /prod/worker/dist ./dist
USER node
CMD ["node", "dist/main.js"]
