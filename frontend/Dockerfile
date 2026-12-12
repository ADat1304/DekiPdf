FROM node:22-alpine AS builder

WORKDIR /app

ARG VITE_API_BASE_URL=""
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM nginx:alpine

COPY docker-entrypoint-nginx.sh /docker-entrypoint.d/40-dekipdf-nginx.sh
RUN chmod +x /docker-entrypoint.d/40-dekipdf-nginx.sh
COPY --from=builder /app/dist /usr/share/nginx/html

ENV PORT=80 \
    BACKEND_UPSTREAM=http://backend:8000

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
