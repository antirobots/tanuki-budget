# Tanuki as one container (DESIGN.md D7). Everything Tanuki keeps (the database, its
# backups and the key for bank connections) is in /app/data: mount a folder there.

# 1. Build the app.
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
# --ignore-scripts: the database library (better-sqlite3) comes with ready-made builds,
# so nothing needs compiling (npm would otherwise try, and fail without a compiler).
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build && npm prune --omit=dev

# 2. Run it: only the built app and what it needs at run time.
FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    TZ=Etc/UTC
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build
COPY --from=build /app/bin ./bin
RUN mkdir -p /app/data && chown node:node /app/data
USER node
VOLUME /app/data
EXPOSE 3000
HEALTHCHECK --interval=1m --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://localhost:3000/settings').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "build/index.js"]
