FROM node:24-bookworm-slim AS base
WORKDIR /app
# LibreOffice открывает PPTX. Carlito, Caladea и Liberation той же ширины, что Calibri, Cambria и Arial: строки не съезжают.
RUN apt-get update && apt-get install -y --no-install-recommends ghostscript libreoffice-impress fonts-dejavu-core fonts-liberation fonts-crosextra-carlito fonts-crosextra-caladea && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./

FROM base AS build
RUN npm ci
COPY . .
RUN npm run build

# docker compose run --rm test
FROM build AS test
ENV REQUIRE_GS=1
CMD ["npm", "test"]

FROM base AS app
ENV NODE_ENV=production HOST=0.0.0.0 DATA_DIR=/data
RUN npm ci --omit=dev && mkdir -p /data && chown node:node /data
COPY server ./server
COPY --from=build /app/demo/dist ./demo/dist
USER node
VOLUME /data
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4400)+'/').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server/src/main.ts"]
