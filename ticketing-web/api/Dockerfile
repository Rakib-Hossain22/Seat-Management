FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
USER node
CMD ["sh", "-c", "npm run migrate && npm run seed && npm start"]
