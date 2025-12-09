import { openai } from '../../config/openai.js';
import { prisma } from '../../db/prisma/client.js';
import { profileAnalysisPrompt } from './prompts/profile-analysis.js';
import { message1Prompt, message2Prompt, message3Prompt } from './prompts/index.js';

/**
 * AI Service
 * Handles OpenAI/DeepSeek interactions for profile analysis and message generation
 */

interface ProspectData {
  firstName: string;
  lastName: string;
  fullName: string;
  headline?: string | undefined;
  location?: string | undefined;
  company?: string | undefined;
  position?: string | undefined;
}

export interface ProfileAnalysis {
  summary: string;
  painPoints: string[];
  interests: string[];
}

interface MessageGenerationOptions {
  tone?: 'CASUAL' | 'PROFESSIONAL' | 'FRIENDLY';
  sequence: 1 | 2 | 3;
  prospectData: ProspectData;
  previousMessages?: string[];
}

class AIService {
  /**
   * Analyze prospect profile using AI
   */
  async analyzeProfile(prospectId: string, tenantId: string): Promise<ProfileAnalysis> {
    // Get prospect
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId,
      },
    });

    if (!prospect) {
      throw new Error('Prospect not found');
    }

    const profileData = {
      firstName: prospect.firstName,
      lastName: prospect.lastName,
      fullName: prospect.fullName,
      headline: prospect.headline ?? undefined,
      location: prospect.location ?? undefined,
      company: prospect.company ?? undefined,
      position: prospect.position ?? undefined,
    };

    try {
      const prompt = profileAnalysisPrompt(profileData);

      if (!openai) {
        throw new Error('OpenAI client is not initialized');
      }

      const response = await openai.chat.completions.create({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        messages: [
          {
            role: 'system',
            content:
              'You are an expert sales analyst who understands B2B pain points and business challenges.',
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        temperature: 0.7,
        max_tokens: 500,
      });

      const content = response.choices[0]?.message?.content || '';

      // Parse the AI response
      const analysis = this.parseProfileAnalysis(content);

      // Update prospect with enrichment data
      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          profileSummary: analysis.summary,
          painPoints: analysis.painPoints,
          interests: analysis.interests,
          enrichedAt: new Date(),
          status: 'ENRICHED',
        },
      });

      // Log usage
      await this.logAIUsage(tenantId);

      return analysis;
    } catch (error: any) {
      console.error('Profile analysis error:', error);
      throw new Error(`Failed to analyze profile: ${error.message}`);
    }
  }

  /**
   * Generate personalized message using AI
   */
  async generateMessage(options: MessageGenerationOptions, tenantId: string): Promise<string> {
    const { sequence, prospectData, tone = 'PROFESSIONAL', previousMessages = [] } = options;

    let promptTemplate: (data: any) => string;

    switch (sequence) {
      case 1:
        promptTemplate = message1Prompt;
        break;
      case 2:
        promptTemplate = message2Prompt;
        break;
      case 3:
        promptTemplate = message3Prompt;
        break;
      default:
        throw new Error('Invalid sequence number');
    }

    const prompt = promptTemplate({
      ...prospectData,
      tone,
      previousMessages,
    });

    try {
      if (!openai) {
        throw new Error('OpenAI client is not initialized');
      }

      const response = await openai.chat.completions.create({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        messages: [
          {
            role: 'system',
            content:
              'You are an expert LinkedIn outreach specialist who writes compelling, personalized messages that get responses.',
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        temperature: 0.8,
        max_tokens: 300,
      });

      const message = response.choices[0]?.message?.content || '';

      // Log usage
      await this.logAIUsage(tenantId);

      return message.trim();
    } catch (error: any) {
      console.error('Message generation error:', error);
      throw new Error(`Failed to generate message: ${error.message}`);
    }
  }

  /**
   * Batch analyze multiple prospects
   */
  async batchAnalyzeProfiles(prospectIds: string[], tenantId: string) {
    const results = [];

    for (const prospectId of prospectIds) {
      try {
        const analysis = await this.analyzeProfile(prospectId, tenantId);
        results.push({
          prospectId,
          success: true,
          analysis,
        });
      } catch (error: any) {
        results.push({
          prospectId,
          success: false,
          error: error.message,
        });
      }

      // Add small delay to avoid rate limits
      await this.delay(500);
    }

    return results;
  }

  /**
   * Analyze reply sentiment (for future use)
   */
  async analyzeReply(replyText: string, tenantId: string) {
    try {
      if (!openai) {
        throw new Error('OpenAI client is not initialized');
      }

      const response = await openai.chat.completions.create({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        messages: [
          {
            role: 'system',
            content:
              'You are an expert at analyzing LinkedIn message replies. Classify the sentiment as: INTERESTED, NOT_INTERESTED, NEUTRAL, or UNCLEAR.',
          },
          {
            role: 'user',
            content: `Analyze this reply and provide the sentiment:\n\n"${replyText}"`,
          },
        ],
        temperature: 0.3,
        max_tokens: 100,
      });

      const sentiment = response.choices[0]?.message?.content || 'UNCLEAR';

      // Log usage
      await this.logAIUsage(tenantId);

      return {
        sentiment: sentiment.trim(),
        originalReply: replyText,
      };
    } catch (error: any) {
      console.error('Reply analysis error:', error);
      return {
        sentiment: 'UNCLEAR',
        originalReply: replyText,
        error: error.message,
      };
    }
  }

  /**
   * Parse profile analysis from AI response
   */
  private parseProfileAnalysis(content: string): ProfileAnalysis {
    const lines = content.split('\n').filter((line) => line.trim());

    let summary = '';
    const painPoints: string[] = [];
    const interests: string[] = [];

    let currentSection = '';

    for (const line of lines) {
      const trimmed = line.trim();

      if (trimmed.toLowerCase().includes('summary:')) {
        currentSection = 'summary';
        summary = trimmed.split(':')[1]?.trim() || '';
      } else if (trimmed.toLowerCase().includes('pain point')) {
        currentSection = 'painPoints';
      } else if (trimmed.toLowerCase().includes('interest')) {
        currentSection = 'interests';
      } else if (trimmed.startsWith('-') || trimmed.match(/^\d+\./)) {
        const item = trimmed.replace(/^[-\d.]\s*/, '').trim();
        if (currentSection === 'painPoints' && item) {
          painPoints.push(item);
        } else if (currentSection === 'interests' && item) {
          interests.push(item);
        }
      } else if (currentSection === 'summary' && trimmed) {
        summary += ' ' + trimmed;
      }
    }

    // Fallback parsing if structured format not found
    if (!summary && lines.length > 0) {
      summary = lines.slice(0, 2).join(' ');
    }

    return {
      summary: summary.trim() || 'Professional with relevant industry experience',
      painPoints: painPoints.length > 0 ? painPoints : ['Business growth challenges'],
      interests: interests.length > 0 ? interests : ['Professional development'],
    };
  }

  /**
   * Log AI usage
   */
  private async logAIUsage(tenantId: string) {
    const currentMonth = new Date().toISOString().slice(0, 7);

    await prisma.usageLog.upsert({
      where: {
        tenantId_resourceType_month: {
          tenantId,
          resourceType: 'AI_REQUEST',
          month: currentMonth,
        },
      },
      update: {
        count: { increment: 1 },
      },
      create: {
        tenantId,
        resourceType: 'AI_REQUEST',
        month: currentMonth,
        count: 1,
      },
    });
  }

  /**
   * Utility delay function
   */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

export const aiService = new AIService();
