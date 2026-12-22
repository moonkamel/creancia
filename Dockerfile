FROM node:22-bookworm
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Aucune connexion à la base pendant la construction : l'adresse sert seulement à charger la configuration.
RUN DATABASE_URL=postgresql://construction@localhost/construction npx prisma generate \
 && DATABASE_URL=postgresql://construction@localhost/construction npm run build \
 && mkdir -p /data && chown -R node:node /data /app/.next
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
USER node
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start"]
