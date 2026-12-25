FROM rust:1-alpine AS build
RUN apk add --no-cache musl-dev
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release
FROM alpine:3.21
COPY --from=build /app/target/release/media-service /usr/local/bin/media-service
EXPOSE 3002
CMD ["media-service"]
