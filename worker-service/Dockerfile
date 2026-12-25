FROM oven/bun:1.4-alpine
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY nest-cli.json tsconfig.json ./
COPY src ./src
RUN bun run build
CMD ["bun", "run", "start"]
