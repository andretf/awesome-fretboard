import { Module } from '@nestjs/common';
import { AudioController } from './audio.controller';
import { AudioRenderService } from './audio-render.service';
import { createScoreStore, SCORE_STORE } from './score-store';

@Module({
  controllers: [AudioController],
  providers: [
    AudioRenderService,
    { provide: SCORE_STORE, useFactory: createScoreStore },
  ],
})
export class AudioModule {}
