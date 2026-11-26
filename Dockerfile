FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS web-build
COPY . .
ENV API_ORIGIN=http://api:4000 NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-bookworm-slim AS web
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 API_ORIGIN=http://api:4000
COPY --from=web-build --chown=node:node /app/.next ./.next
COPY --from=web-build --chown=node:node /app/public ./public
COPY --from=web-build --chown=node:node /app/package.json /app/next.config.mjs ./
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
USER node
EXPOSE 3000
CMD ["npm","start"]

FROM node:22-bookworm-slim AS api
WORKDIR /app
ENV NODE_ENV=production API_HOST=0.0.0.0
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --chown=node:node api ./api
COPY --chown=node:node db ./db
USER node
EXPOSE 4000
CMD ["node","api/server.mjs"]
