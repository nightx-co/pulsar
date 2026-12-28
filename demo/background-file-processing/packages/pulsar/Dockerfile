FROM oven/bun:1-slim AS base
WORKDIR /usr/src/app

FROM base AS install
RUN mkdir -p /temp/dev /temp/prod
COPY package.json bun.lock* /temp/dev/
COPY packages/pulsar/package.json /temp/dev/packages/pulsar/
COPY packages/infrastructure/package.json /temp/dev/packages/infrastructure/
RUN cd /temp/dev && bun install --frozen-lockfile --production=false

COPY package.json bun.lock* /temp/prod/
COPY packages/pulsar/package.json /temp/prod/packages/pulsar/
COPY packages/infrastructure/package.json /temp/prod/packages/infrastructure/
RUN cd /temp/prod && bun install --frozen-lockfile --production

FROM base AS test
COPY --from=install /temp/dev/node_modules node_modules
COPY packages/pulsar ./packages/pulsar
COPY packages/infrastructure ./packages/infrastructure
RUN bun test ./packages/pulsar

FROM base AS release
ENV NODE_ENV=production
COPY --from=install /temp/prod/node_modules node_modules
COPY --from=test /usr/src/app/packages/pulsar/src ./src
COPY --from=test /usr/src/app/packages/pulsar/package.json .
COPY --from=test /usr/src/app/packages/pulsar/tsconfig.json .
COPY --from=test /usr/src/app/packages/infrastructure/src ./packages/infrastructure/src

USER bun
EXPOSE 4500/tcp
ENTRYPOINT ["bun", "run", "src/index.ts"]