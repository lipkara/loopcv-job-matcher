FROM node:22-alpine

WORKDIR /app

# Dependencies first: this layer stays cached until package*.json change.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src

ENV NODE_ENV=production
EXPOSE 3000
USER node
CMD ["node", "src/server.js"]
