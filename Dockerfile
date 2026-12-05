FROM node:24-alpine

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN npm ci --workspaces --if-present

COPY packages ./packages
COPY apps/api ./apps/api
COPY apps/web ./apps/web
COPY scripts ./scripts

RUN npm run build && mkdir -p /app/.kigly-data/blobs && chown -R node:node /app/.kigly-data

USER node

ENV NODE_ENV=production
ENV PORT=4000
EXPOSE 4000

CMD ["npm", "start"]
