FROM node:24.20.0-bookworm-slim AS build
WORKDIR /repo/apps/studio
COPY apps/studio/package.json apps/studio/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY packages/contracts/features/ /repo/packages/contracts/features/
COPY apps/studio/ ./
RUN npm run build

FROM nginx:alpine
COPY --from=build /repo/apps/studio/dist/ /usr/share/nginx/html/
