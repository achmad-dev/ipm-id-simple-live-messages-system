import { Module } from "@nestjs/common";
import { DeliveryConsumer } from "./infrastructure/delivery.consumer.js";
import { DeliveryRepository } from "./repositories/delivery.repository.js";
import { DeliveryService } from "./services/delivery.service.js";

@Module({
  providers: [DeliveryRepository, DeliveryService, DeliveryConsumer],
})
export class AppModule {}
