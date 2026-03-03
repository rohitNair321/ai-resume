import { Injectable, BadRequestException } from '@nestjs/common';
import { OptimizeExperienceDto } from './dto/optimize-experience.dto';
import { OpenAIProvider } from './providers/open-ai.provider';
import { PrismaService } from 'src/prisma/prisma.service';

@Injectable()
export class AiService {
  constructor(
    private readonly openAIProvider: OpenAIProvider,
    private readonly prisma: PrismaService,
  ) {}

  async run(data: OptimizeExperienceDto) {
    if (!data?.meta?.tool) {
      throw new BadRequestException('Tool is required');
    }

    const startTime = Date.now();

    let result;

    switch (data.meta.tool) {
      case 'experience_optimizer':
        result = await this.openAIProvider.run(data);
        break;

      default:
        throw new BadRequestException('Unsupported tool');
    }

    const duration = Date.now() - startTime;

    await this.prisma.generation.create({
      data: {
        toolType: data.meta.tool,
        inputData: JSON.parse(JSON.stringify(data)),
        outputData: JSON.parse(JSON.stringify(result)),
        executionTimeMs: duration, // optional column if added
      },
    });

    return result;
  }
}