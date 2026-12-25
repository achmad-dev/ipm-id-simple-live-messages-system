The delivery provider uses PostgreSQL and RabbitMQ adapters in `delivery.consumer.ts`; retry messages pass through a TTL queue and exhausted messages enter the dead-letter queue.
