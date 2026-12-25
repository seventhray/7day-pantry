# The app, its gateway and its database in one container. compose.yaml runs it.
FROM docker.io/library/node:24-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
# Shown in About beside the version, in the place of the commit
ARG LIST_VERSION=
RUN LIST_VERSION="$LIST_VERSION" npm run setup && npm ci --omit=dev --no-audit --no-fund && rm -rf server/node_modules web/node_modules

FROM docker.io/library/node:24-slim
WORKDIR /app
COPY --from=build /app .
RUN mkdir /data && chown node:node /data
USER node
ENV LIST_FOLDER=/data LIST_HOST=0.0.0.0 LIST_PORT=4290
VOLUME /data
EXPOSE 4290
CMD ["node", "scripts/start.ts"]
