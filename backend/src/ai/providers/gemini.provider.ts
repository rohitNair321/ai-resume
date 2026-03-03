import { BadRequestException } from '@nestjs/common';
import { AIProvider } from './ai-provider.interface';
import { GoogleGenerativeAI } from '@google/generative-ai';

export class GeminiProvider{
    // private genAI: GoogleGenerativeAI;

    // constructor() {
    //     if (!process.env.GEMINI_API_KEY) {
    //         throw new Error('GEMINI_API_KEY not found');
    //     }

    //     this.genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    // }

    // async optimizeExperience(data: any) {
    //     const model = this.genAI.getGenerativeModel({ model: "models/gemini-1.5-flash" });

    //     const prompt = `
    //     You are a senior technical recruiter.

    //     Candidate Details:
    //     - Target Role: ${data.targetRole}
    //     - Years of Experience: ${data.yearsOfExperience}
    //     - Company Type: ${data.companyType}
    //     - Content: ${data.content}

    //     Rewrite the experience section.

    //     Return STRICTLY valid JSON only:
    //     {
    //     "optimized_version": "",
    //     "quantified_version": "",
    //     "recruiter_focused_version": "",
    //     "improvement_suggestions": []
    //     }

    //     Experience:
    //     ${data.content}
    //     `;

    //     try {
    //         const result = await model.generateContent(prompt);
    //         const response = result.response.text();
    //         const cleaned = response
    //             .replace(/```json/g, '')
    //             .replace(/```/g, '')
    //             .trim();
    //         return this.parseGeminiResponse(cleaned);
    //     } catch (error) {
    //         throw new BadRequestException(`Gemini API error: ${error.message}`);
    //     }
    // }

    // private parseGeminiResponse(response: string): Record<string, any> {
    //     try {
    //         const cleaned = response.replace(/```json|```/g, '').trim();
    //         return JSON.parse(cleaned);
    //     } catch (error) {
    //         throw new BadRequestException('Gemini returned invalid JSON');
    //     }
    // }
}
