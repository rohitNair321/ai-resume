FROM node:20-alpine AS builder
WORKDIR /app
ARG API_URL=http://localhost:3000
ENV API_URL=$API_URL
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build -- --configuration production && \
    (test -f /app/dist/portfolio-site/browser/index.html || cp /app/dist/portfolio-site/browser/index.csr.html /app/dist/portfolio-site/browser/index.html)

FROM nginx:alpine
COPY --from=builder /app/dist/portfolio-site/browser /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
