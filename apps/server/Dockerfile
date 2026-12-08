FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json ./
COPY packages ./packages
COPY apps ./apps
COPY config ./config
COPY tsconfig.json ./
RUN npm install
RUN npm run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    FLUE_MODELS_CONFIG=/app/config/models.yaml

COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps/server ./apps/server
COPY --from=build /app/config ./config

RUN groupadd --gid 1001 app \
  && useradd --uid 1001 --gid app --create-home --home-dir /home/app app \
  && chown -R app:app /app

USER app
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/server/dist/server.mjs"]
