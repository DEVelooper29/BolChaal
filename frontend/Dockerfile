FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 BOLCHAAL_DOCKER=1
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
# Next.js rewrites and NEXT_PUBLIC_* variables are captured at build time.
ARG BACKEND_URL=http://backend:8000
ARG AGENT_URL=http://agent:8001
ARG NEXT_PUBLIC_ENABLE_SIMULATION=true
ARG NEXT_PUBLIC_NAVIGATION_UPDATE_INTERVAL_MS=10000
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_ENABLE_PHONE_OTP=false
ENV BACKEND_URL=$BACKEND_URL \
    AGENT_URL=$AGENT_URL \
    NEXT_PUBLIC_ENABLE_SIMULATION=$NEXT_PUBLIC_ENABLE_SIMULATION \
    NEXT_PUBLIC_NAVIGATION_UPDATE_INTERVAL_MS=$NEXT_PUBLIC_NAVIGATION_UPDATE_INTERVAL_MS \
    NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \
    NEXT_PUBLIC_ENABLE_PHONE_OTP=$NEXT_PUBLIC_ENABLE_PHONE_OTP
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 BOLCHAAL_DOCKER=1
COPY --from=build --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/next.config.mjs ./next.config.mjs
USER node
EXPOSE 3000
CMD ["npm", "run", "start"]
