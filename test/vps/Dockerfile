# Mirrors the christmas-community runtime (node:24.22.3-alpine, running as root)
# with the two tools the new fetch layer uses. Build from the repo root:
#   docker build -f test/vps/Dockerfile --build-arg GIT_COMMIT=$(git rev-parse --short HEAD) -t gpd-test .
FROM node:24.22.3-alpine

RUN apk --no-cache add curl chromium

ARG CURL_IMPERSONATE_VERSION=v2.3.2
RUN arch="$(uname -m)" && \
    wget -qO- "https://github.com/lexiforest/curl-impersonate/releases/download/${CURL_IMPERSONATE_VERSION}/curl-impersonate-${CURL_IMPERSONATE_VERSION}.${arch}-linux-musl.tar.gz" \
      | tar -xz -C /usr/local/bin curl-impersonate

ENV GPD_CHROMIUM_PATH=/usr/bin/chromium

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY . .
ARG GIT_COMMIT=unknown
RUN echo "$GIT_COMMIT" > /app/.commit

CMD ["sh", "test/vps/run-all.sh"]
