FROM node:24-alpine
WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public
ENV PORT=8787 NODE_ENV=production
EXPOSE 8787
CMD ["node", "server.js"]
