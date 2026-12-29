# Dispatch's server on a server of its own: sync, IDLE, snooze and send later, mute and filters, and the booking pages,
# with the UI for a browser when DISPATCH_UI=1. See server/standalone.ts for what it reads from the environment, and
# compose.yaml for running it.

# The UI, and the server bundled with only the code it runs from its dependencies (server/rolldown.config.ts), built
# with the dev dependencies; Electron's own binary isn't needed for either.
FROM node:24.23.0-alpine3.24 AS build
WORKDIR /dispatch
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY vite.config.ts ./
COPY assets/icon.svg assets/logo.svg assets/
COPY ui ui
COPY server server
RUN npx vite build && npx rolldown -c server/rolldown.config.ts

# Node alone, without npm, and what the build made.
FROM alpine:3.24
RUN apk add --no-cache libstdc++ && adduser -D -u 1000 dispatch && mkdir /data && chown dispatch:dispatch /data
COPY --from=build /usr/local/bin/node /usr/local/bin/node
WORKDIR /dispatch
COPY package.json LICENSE NOTICE ./
COPY --from=build /dispatch/dist/ui dist/ui
COPY --from=build /dispatch/dist/server server
ENV NODE_ENV=production DISPATCH_DATA=/data
USER dispatch
VOLUME /data
EXPOSE 4517
CMD ["node", "server/standalone.js"]
