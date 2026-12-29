FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg unzip ca-certificates fonts-noto fonts-noto-core \
    libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 \
    libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 libpango-1.0-0 \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json encoder.js content.json ./
COPY local-page ./local-page
COPY music ./music
RUN npm install --omit=dev --no-fund --no-audit \
 && npx @puppeteer/browsers install chrome-headless-shell@stable
# Secrets via host env only: YOUTUBE_STREAM_KEY, EVENT_SECRET, YT_API_KEY.
# Schedule built in: live 18:00-24:00 IST, waits outside the window.
ENV PORT=8795
EXPOSE 8795
CMD ["node", "encoder.js"]
