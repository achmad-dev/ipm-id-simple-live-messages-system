import { Module } from "@nestjs/common";
import { DeliveryConsumer } from "./infrastructure/delivery.consumer.js";
@Module({ providers: [DeliveryConsumer] })
export class AppModule {}
