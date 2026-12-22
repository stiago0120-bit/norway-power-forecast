FROM oven/bun:1-alpine
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY . .
RUN bun run build
ENV PORT=3000
EXPOSE 3000
USER bun
CMD ["bun", "run", "start"]
