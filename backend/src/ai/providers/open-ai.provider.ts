import OpenAI from 'openai';
import { OptimizeExperienceDto } from '../dto/optimize-experience.dto';
import { BadRequestException, Injectable } from '@nestjs/common';

@Injectable()
export class OpenAIProvider {
    private openai: OpenAI;

    constructor() {
        if (!process.env.OPENAI_API_KEY) {
            throw new Error('OPENAI_API_KEY not configured');
        }

        this.openai = new OpenAI({
            apiKey: process.env.OPENAI_API_KEY,
        });
    }

    async run(data: OptimizeExperienceDto) {
        const prompt = this.buildPrompt(data);

        try {
            const response = await this.openai.chat.completions.create({
                model: 'gpt-4o-mini',
                messages: [
                    {
                        role: 'system',
                        content:
                            'You are a senior technical recruiter. Always return strictly valid JSON only.',
                    },
                    {
                        role: 'user',
                        content: prompt,
                    },
                ],
                temperature: this.getTemperature(data.meta.intensity),
                max_tokens: 700,
            });

            const content = response.choices[0]?.message?.content ?? '';

            return this.parseAIResponse(content);
        } catch (error: any) {
            console.error('OpenAI Error:', error?.message);
            throw new BadRequestException(
                `AI service error: ${error.message}`,
            );
        }
    }

    private buildPrompt(data: OptimizeExperienceDto): string {
        return `
            Target Role: ${data.candidate.targetRole}
            Years of Experience: ${data.candidate.yearsOfExperience}
            Company Type: ${data.candidate.companyType}
            Tone: ${data.meta.tone}
            Rewrite Intensity: ${data.meta.intensity}

            Experience:
            ${data.experience.content}

            Return STRICT JSON:
            {
            "optimized_version": "",
            "quantified_version": "",
            "recruiter_focused_version": "",
            "improvement_suggestions": []
            }
        `;
    }

    private getTemperature(intensity: string): number {
        switch (intensity) {
            case 'aggressive':
                return 0.7;
            case 'balanced':
                return 0.4;
            case 'conservative':
                return 0.2;
            default:
                return 0.4;
        }
    }

    private parseAIResponse(
        content: string | null | undefined,
    ): Record<string, any> {
        try {
            if (!content) {
                throw new Error('Empty response');
            }

            const cleaned = content
                .replace(/```json/g, '')
                .replace(/```/g, '')
                .trim();

            return JSON.parse(cleaned);
        } catch {
            throw new BadRequestException('AI returned invalid JSON');
        }
    }
}