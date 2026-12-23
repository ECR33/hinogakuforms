FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json ./
RUN npm install --no-audit --no-fund
COPY lib.mjs qr-dot-png.mjs server.mjs ./
ENV TZ=Asia/Tokyo
EXPOSE 8080
CMD ["node", "server.mjs"]
