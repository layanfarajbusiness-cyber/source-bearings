# Build with repository root as context:
# docker build -f apps/web/Dockerfile -t procli-web .
FROM node:22-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
COPY . .
RUN corepack pnpm install --frozen-lockfile
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ARG PROCLI_WEB_PUBLIC_ORIGIN
ARG PROCLI_API_URL
ENV NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=$NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ENV PROCLI_WEB_PUBLIC_ORIGIN=$PROCLI_WEB_PUBLIC_ORIGIN
ENV PROCLI_API_URL=$PROCLI_API_URL
RUN corepack pnpm --filter @procli/web... build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
