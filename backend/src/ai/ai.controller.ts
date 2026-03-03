import { Body, Controller, Post } from '@nestjs/common';
import { AiService } from './ai.service';
import { OptimizeExperienceDto } from './dto/optimize-experience.dto';

@Controller('ai')
export class AiController {
  constructor(private readonly aiService: AiService) {}

  @Post('run')
  async run(@Body() dto: OptimizeExperienceDto) {
    return this.aiService.run(dto);
  }
}