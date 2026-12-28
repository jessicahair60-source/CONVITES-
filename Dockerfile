FROM node:22-alpine
RUN apk add --no-cache ffmpeg
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=3000
COPY package*.json ./
RUN npm install --omit=dev && npm cache clean --force
COPY . .
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "server.js"]
