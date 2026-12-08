# Build from the repository root.
FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN corepack pnpm install --frozen-lockfile
RUN corepack pnpm --filter @procli/api... build
RUN corepack pnpm --filter @procli/api deploy --prod /prod/api

FROM node:22-alpine AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001
WORKDIR /app
COPY --from=build --chown=node:node /prod/api/package.json ./package.json
COPY --from=build --chown=node:node /prod/api/node_modules ./node_modules
COPY --from=build --chown=node:node /prod/api/dist ./dist
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]
