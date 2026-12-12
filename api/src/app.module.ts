import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AudioModule } from './audio/audio.module';
import { HealthController } from './health.controller';

@Module({
  imports: [AudioModule, ThrottlerModule.forRoot([{ ttl: 60_000, limit: 12 }])],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
