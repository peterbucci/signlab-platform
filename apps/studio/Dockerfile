FROM node:24.20.0-bookworm-slim AS build
WORKDIR /repo/apps/studio
COPY apps/studio/package.json apps/studio/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY packages/contracts/architectures/ /repo/packages/contracts/architectures/
COPY packages/contracts/features/ /repo/packages/contracts/features/
COPY packages/contracts/jobs/types.ts /repo/packages/contracts/jobs/types.ts
COPY apps/studio/ ./
RUN npm run build

FROM nginx:alpine
COPY apps/studio/monitor.conf /etc/nginx/conf.d/default.conf
COPY apps/studio/monitor-sw.js /usr/share/nginx/html/
COPY --from=build /repo/apps/studio/dist/ /usr/share/nginx/html/
