import { openai, aiConfig } from '../../config/openai.js';
import { profileAnalysisPrompt } from './prompts/profile-analysis.js';
import { message1Prompt, message2Prompt, message3Prompt } from './prompts/index.js';
/**
 * AI Service
 * Handles OpenAI/DeepSeek interactions for profile analysis and message generation
 */

// Helper to get prisma client
async function getPrisma() {
  const { prisma } = await import('../../db/prisma/client.js');
  return prisma;
}

interface ProspectData {
  firstName: string;
  lastName: string;
  fullName: string;
  headline?: string | undefined;
  location?: string | undefined;
  company?: string | undefined;
  position?: string | undefined;
  summary?: string | undefined;        // Step 6: Profile summary from Sales Nav
  jobDescription?: string | undefined; // Step 6: Job description from profile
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

interface ConversationAnalysis {
  chatId: string;
  participantName: string;
  messageCount: number;
  sentiment: 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE' | 'MIXED';
  keyTopics: string[];
  summary: string;
  suggestedActions: string[];
  conversationStage: 'INITIAL' | 'ENGAGED' | 'INTERESTED' | 'NEGOTIATING' | 'CLOSED';
}

interface GenerateReplyOptions {
  chatId: string;
  tenantId: string;
  tone?: 'CASUAL' | 'PROFESSIONAL' | 'FRIENDLY';
  additionalContext?: string;
}

interface OptimizeMessageOptions {
  message: string;
  tone?: 'CASUAL' | 'PROFESSIONAL' | 'FRIENDLY';
  context?: string;
  tenantId: string;
}

class AIService {
  /**
   * Check if AI is available and throw error if not
   */
  private ensureAIAvailable() {
    if (!aiConfig.enabled || !openai) {
      throw new Error(
        `AI features are currently disabled. ${
          aiConfig.provider === 'DEEPSEEK'
            ? 'DEEPSEEK_API_KEY is not configured.'
            : 'OPENAI_API_KEY is not configured.'
        }`,
      );
    }
  }

  /**
   * Make AI completion request with error handling
   */
  private async makeCompletion(
    systemPrompt: string,
    userPrompt: string,
    options: {
      temperature?: number;
      maxTokens?: number;
    } = {},
  ) {
    this.ensureAIAvailable();

    try {
      const response = await openai!.chat.completions.create({
        model: aiConfig.model,
        messages: [
          {
            role: 'system',
            content: systemPrompt,
          },
          {
            role: 'user',
            content: userPrompt,
          },
        ],
        temperature: options.temperature ?? aiConfig.temperature,
        max_tokens: options.maxTokens ?? aiConfig.maxTokens,
      });

      const content = response.choices[0]?.message?.content;

      if (!content) {
        throw new Error('No content received from AI provider');
      }

      return content;
    } catch (error: any) {
      console.error('AI completion error:', error);

      // Handle specific error types
      if (error.code === 'insufficient_quota') {
        throw new Error('AI provider quota exceeded. Please check your account.');
      }

      if (error.code === 'invalid_api_key') {
        throw new Error('Invalid API key. Please check your configuration.');
      }

      throw new Error(`AI request failed: ${error.message}`);
    }
  }

  /**
   * Analyze prospect profile using AI
   */
  async analyzeProfile(prospectId: string, tenantId: string): Promise<ProfileAnalysis> {
    const prisma = await getPrisma();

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
      summary: prospect.summary ?? undefined,              // Step 6: Include profile summary
      jobDescription: prospect.jobDescription ?? undefined, // Step 6: Include job description
    };

    const prompt = profileAnalysisPrompt(profileData);

    const content = await this.makeCompletion(
      'You are an expert sales analyst who understands B2B pain points and business challenges.',
      prompt,
      { temperature: 0.7, maxTokens: 500 },
    );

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

    const message = await this.makeCompletion(
      'You are an expert LinkedIn outreach specialist who writes compelling, personalized messages that get responses.',
      prompt,
      { temperature: 0.8, maxTokens: 300 },
    );

    // Log usage
    await this.logAIUsage(tenantId);

    return message.trim();
  }

  /**
   * Scrape all webhooks and analyze conversations
   */
  async scrapeAndAnalyzeAllConversations(tenantId: string, limit: number = 100) {
    const prisma = await getPrisma();

    // Fetch all webhooks for the tenant
    const webhooks = await prisma.webhookEvent.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    if (webhooks.length === 0) {
      return {
        totalConversations: 0,
        analyses: [],
        message: 'No conversations found',
      };
    }

    // Group by chat_id
    const conversationMap = new Map<string, any[]>();

    webhooks.forEach((webhook) => {
      const payload = webhook.payload as any;
      const chatId = payload.chat_id;

      if (!conversationMap.has(chatId)) {
        conversationMap.set(chatId, []);
      }
      conversationMap.get(chatId)!.push(webhook);
    });

    // Analyze each conversation
    const analyses: ConversationAnalysis[] = [];

    for (const [chatId, messages] of conversationMap.entries()) {
      try {
        const analysis = await this.analyzeConversation(chatId, tenantId);
        analyses.push(analysis);

        // Small delay to avoid rate limits
        await this.delay(300);
      } catch (error) {
        console.error(`Failed to analyze conversation ${chatId}:`, error);
      }
    }

    return {
      totalConversations: conversationMap.size,
      totalMessages: webhooks.length,
      analyses,
      scrapedAt: new Date().toISOString(),
    };
  }

  /**
   * Analyze a single conversation
   */
  async analyzeConversation(chatId: string, tenantId: string): Promise<ConversationAnalysis> {
    const prisma = await getPrisma();

    let webhooks: any[] = [];

    try {
      // ✅ Remove tenantId filter
      webhooks = await prisma.$queryRaw`
      SELECT * FROM "WebhookEvent"
      WHERE "payload"->>'chat_id' = ${chatId}
      ORDER BY "createdAt" ASC
    `;
    } catch (queryError) {
      console.log('JSON query failed, trying alternative method...');
      const allWebhooks = await prisma.webhookEvent.findMany({
        orderBy: { createdAt: 'asc' },
      });

      // ✅ REASSIGN (remove 'const')
      webhooks = allWebhooks.filter((w: any) => {
        const payload = w.payload as any;
        return payload?.chat_id === chatId;
      });
    }

    if (!Array.isArray(webhooks) || webhooks.length === 0) {
      throw new Error('No messages found for this conversation');
    }

    // Build conversation context
    const messages = webhooks.map((w: any) => {
      const payload = w.payload as any;
      return {
        sender: payload.sender?.attendee_name || 'Unknown',
        message: payload.message,
        timestamp: payload.timestamp,
      };
    });

    const firstPayload = webhooks[0].payload as any;
    const participantName = firstPayload.attendees?.[0]?.attendee_name || 'Unknown';

    // Create prompt for AI analysis
    const conversationText = messages.map((m) => `[${m.sender}]: ${m.message}`).join('\n');

    const prompt = `Analyze this LinkedIn conversation and provide detailed insights:

CONVERSATION:
${conversationText}

PARTICIPANT: ${participantName}
TOTAL MESSAGES: ${messages.length}

Provide analysis in this format:

SENTIMENT: [POSITIVE/NEUTRAL/NEGATIVE/MIXED]

KEY TOPICS:
- Topic 1
- Topic 2
- Topic 3

SUMMARY:
[2-3 sentence summary of the conversation]

CONVERSATION STAGE: [INITIAL/ENGAGED/INTERESTED/NEGOTIATING/CLOSED]

SUGGESTED ACTIONS:
- Action 1
- Action 2
- Action 3`;

    const content = await this.makeCompletion(
      'You are an expert sales conversation analyst who understands LinkedIn messaging dynamics and can identify opportunities, sentiment, and next best actions.',
      prompt,
      { temperature: 0.7, maxTokens: 800 },
    );

    const analysis = this.parseConversationAnalysis(
      content,
      chatId,
      participantName,
      messages.length,
    );

    // Log usage
    await this.logAIUsage(tenantId);

    return analysis;
  }

  /**
   * Generate AI reply based on conversation context
   */
  async generateReply(options: GenerateReplyOptions): Promise<string> {
    const { chatId, tenantId, tone = 'PROFESSIONAL', additionalContext } = options;
    const prisma = await getPrisma();

    // Fetch conversation history
    let webhooks: any[] = []; // ✅ Initialize as empty array

    try {
      // ✅ Remove tenantId from query since table doesn't have it
      webhooks = await prisma.$queryRaw`
      SELECT * FROM "WebhookEvent"
      WHERE "payload"->>'chat_id' = ${chatId}
      ORDER BY "createdAt" ASC
      LIMIT 20
    `;
    } catch (queryError) {
      console.log('JSON query failed, using alternative method...');

      // ✅ Fetch all webhooks and filter
      const allWebhooks = await prisma.webhookEvent.findMany({
        orderBy: { createdAt: 'asc' },
        take: 500, // Safety limit
      });

      // ✅ REASSIGN (not const) - filter by chatId
      webhooks = allWebhooks
        .filter((w: any) => {
          const payload = w.payload as any;
          return payload?.chat_id === chatId;
        })
        .slice(-20); // Last 20 messages
    }

    // ✅ Validate we have messages
    if (!Array.isArray(webhooks) || webhooks.length === 0) {
      throw new Error('No conversation history found');
    }

    // Build conversation context
    const messages = webhooks.map((w: any) => {
      const payload = w.payload as any;
      return {
        sender: payload.sender?.attendee_name || 'Unknown',
        message: payload.message,
        timestamp: payload.timestamp,
      };
    });

    const firstPayload = webhooks[0].payload as any;
    const participantName = firstPayload.attendees?.[0]?.attendee_name || 'Unknown';
    const participantTitle =
      firstPayload.attendees?.[0]?.attendee_specifics?.occupation || 'Professional';

    const conversationText = messages.map((m) => `[${m.sender}]: ${m.message}`).join('\n');
    const lastMessage = messages[messages.length - 1];

    if (!lastMessage) {
      throw new Error('Conversation has no last message');
    }

    const toneGuide = {
      CASUAL: 'casual and friendly, like talking to a colleague',
      PROFESSIONAL: 'professional and respectful, maintaining business etiquette',
      FRIENDLY: 'warm and approachable, building rapport',
    }[tone];

    const prompt = `Generate a thoughtful reply to this LinkedIn conversation.

PARTICIPANT: ${participantName}
ROLE: ${participantTitle}
TONE: ${toneGuide}

CONVERSATION HISTORY:
${conversationText}

LAST MESSAGE FROM ${lastMessage.sender}:
"${lastMessage.message}"

${additionalContext ? `ADDITIONAL CONTEXT:\n${additionalContext}\n` : ''}

GUIDELINES:
- Keep reply under 150 words
- Reference specific points from their last message
- Be natural and conversational
- Add value or ask a relevant follow-up question
- Maintain the conversation's natural flow
- ${tone === 'CASUAL' ? 'Use a relaxed, friendly tone' : tone === 'FRIENDLY' ? 'Be warm but professional' : 'Stay professional and courteous'}

Generate the reply now:`;

    const reply = await this.makeCompletion(
      'You are an expert LinkedIn messaging assistant who writes natural, engaging replies that build relationships and move conversations forward.',
      prompt,
      { temperature: 0.8, maxTokens: 300 },
    );

    // Log usage (tenantId still used for logging)
    await this.logAIUsage(tenantId);

    return reply.trim();
  }
  /**
   * Suggest follow-up timing and content
   */
  async suggestFollowup(chatId: string, tenantId: string) {
    const prisma = await getPrisma();

    let webhooks: any[] = [];

    try {
      // ✅ Remove tenantId filter
      webhooks = await prisma.$queryRaw`
      SELECT * FROM "WebhookEvent"
      WHERE "payload"->>'chat_id' = ${chatId}
      ORDER BY "createdAt" DESC
      LIMIT 10
    `;
    } catch (queryError) {
      const allWebhooks = await prisma.webhookEvent.findMany({
        orderBy: { createdAt: 'desc' },
      });

      // ✅ REASSIGN (remove 'const')
      webhooks = allWebhooks
        .filter((w: any) => {
          const payload = w.payload as any;
          return payload?.chat_id === chatId;
        })
        .slice(0, 10);
    }

    if (!Array.isArray(webhooks) || webhooks.length === 0) {
      throw new Error('No conversation history found');
    }

    const lastMessage = webhooks[0].payload as any;
    const lastMessageTime = new Date(lastMessage.timestamp);
    const hoursSince = (Date.now() - lastMessageTime.getTime()) / (1000 * 60 * 60);

    const messages = webhooks
      .reverse()
      .map((w: any) => {
        const payload = w.payload as any;
        return `[${payload.sender?.attendee_name}]: ${payload.message}`;
      })
      .join('\n');

    const prompt = `Based on this LinkedIn conversation, suggest when and what to follow up with:

CONVERSATION:
${messages}

HOURS SINCE LAST MESSAGE: ${Math.round(hoursSince)}

Provide:
1. TIMING: When to follow up (Now, In 1 day, In 3 days, In 1 week, etc.)
2. REASON: Why this timing makes sense
3. SUGGESTED MESSAGE: A brief follow-up message

Format your response as:
TIMING: [timing]
REASON: [reason]
MESSAGE: [message]`;

    const content = await this.makeCompletion(
      'You are an expert at timing LinkedIn follow-ups for maximum engagement.',
      prompt,
      { temperature: 0.7, maxTokens: 300 },
    );

    // Parse response
    const lines = content.split('\n');
    let timing = 'In 2-3 days';
    let reason = 'Good time to follow up';
    let message = '';

    for (const line of lines) {
      if (line.toLowerCase().includes('timing:')) {
        timing = line.split(':')[1]?.trim() || timing;
      } else if (line.toLowerCase().includes('reason:')) {
        reason = line.split(':')[1]?.trim() || reason;
      } else if (line.toLowerCase().includes('message:')) {
        message = line.split(':')[1]?.trim() || '';
      }
    }

    await this.logAIUsage(tenantId);

    return { timing, reason, message: message || 'Follow up on our previous conversation.' };
  }

  /**
   * Optimize/improve a message draft
   */
  async optimizeMessage(options: OptimizeMessageOptions): Promise<string> {
    const { message, tone = 'PROFESSIONAL', context, tenantId } = options;

    const toneGuide = {
      CASUAL: 'casual and friendly',
      PROFESSIONAL: 'professional and polished',
      FRIENDLY: 'warm and approachable',
    }[tone];

    const prompt = `Improve this LinkedIn message while keeping its core intent:

ORIGINAL MESSAGE:
"${message}"

${context ? `CONTEXT: ${context}\n` : ''}

TONE: ${toneGuide}

Make it:
- More engaging and natural
- Clear and concise
- Error-free
- ${tone === 'PROFESSIONAL' ? 'Professional but not robotic' : tone === 'FRIENDLY' ? 'Warm but professional' : 'Casual but respectful'}

Return ONLY the improved message, nothing else.`;

    const optimized = await this.makeCompletion(
      "You are an expert at improving LinkedIn messages while preserving the sender's voice and intent.",
      prompt,
      { temperature: 0.7, maxTokens: 300 },
    );

    await this.logAIUsage(tenantId);

    return optimized.trim();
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

      await this.delay(500);
    }

    return results;
  }

  /**
   * Analyze reply sentiment
   */
  async analyzeReply(replyText: string, tenantId: string) {
    try {
      const content = await this.makeCompletion(
        'You are an expert at analyzing LinkedIn message replies. Classify the sentiment as: INTERESTED, NOT_INTERESTED, NEUTRAL, or UNCLEAR.',
        `Analyze this reply and provide the sentiment:\n\n"${replyText}"`,
        { temperature: 0.3, maxTokens: 100 },
      );

      const sentiment = content.trim();
      await this.logAIUsage(tenantId);

      return {
        sentiment,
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
   * Parse conversation analysis from AI response
   */
  private parseConversationAnalysis(
    content: string,
    chatId: string,
    participantName: string,
    messageCount: number,
  ): ConversationAnalysis {
    const lines = content.split('\n').filter((line) => line.trim());

    let sentiment: any = 'NEUTRAL';
    const keyTopics: string[] = [];
    let summary = '';
    const suggestedActions: string[] = [];
    let conversationStage: any = 'INITIAL';
    let currentSection = '';

    for (const line of lines) {
      const trimmed = line.trim();
      const lower = trimmed.toLowerCase();

      if (lower.includes('sentiment:')) {
        const sentimentText = trimmed.split(':')[1]?.trim().toUpperCase();
        if (sentimentText && ['POSITIVE', 'NEUTRAL', 'NEGATIVE', 'MIXED'].includes(sentimentText)) {
          sentiment = sentimentText;
        }
      } else if (lower.includes('key topics')) {
        currentSection = 'topics';
      } else if (lower.includes('summary')) {
        currentSection = 'summary';
      } else if (lower.includes('conversation stage')) {
        currentSection = 'stage';
        const stageText = trimmed.split(':')[1]?.trim().toUpperCase();
        if (
          stageText &&
          ['INITIAL', 'ENGAGED', 'INTERESTED', 'NEGOTIATING', 'CLOSED'].includes(stageText)
        ) {
          conversationStage = stageText;
        }
      } else if (lower.includes('suggested actions')) {
        currentSection = 'actions';
      } else if (trimmed.startsWith('-')) {
        const item = trimmed.replace(/^-\s*/, '').trim();
        if (currentSection === 'topics' && item) {
          keyTopics.push(item);
        } else if (currentSection === 'actions' && item) {
          suggestedActions.push(item);
        }
      } else if (currentSection === 'summary' && trimmed) {
        summary += (summary ? ' ' : '') + trimmed;
      }
    }

    return {
      chatId,
      participantName,
      messageCount,
      sentiment,
      keyTopics: keyTopics.length > 0 ? keyTopics : ['General discussion'],
      summary: summary || 'Active conversation with prospect',
      suggestedActions: suggestedActions.length > 0 ? suggestedActions : ['Continue engagement'],
      conversationStage,
    };
  }

  /**
   * Log AI usage
   */
  private async logAIUsage(tenantId: string) {
    const prisma = await getPrisma();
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
   * Generate AI keywords and industries based on partner types
   * Returns keywords and industries specific to each partner type combination
   */
  async generateKeywords(partnerTypes: string[], tenantId: string): Promise<{ keywords: string[]; industries: string[] }> {
    this.ensureAIAvailable();

    // Map partner types to specific context for better AI generation
    const partnerTypeContext: Record<string, string> = {
      'Advisors': 'Travel advisors, luxury travel consultants, concierge services, travel planning experts',
      'DMCs': 'Destination management companies, tour operators, travel agencies, ground handlers',
      'Hotels': 'Hotels, resorts, hospitality management, accommodation providers, hotel chains',
      'Retreats': 'Retreat centers, wellness retreats, yoga retreats, spiritual retreats, wellness programs',
      'Planners': 'Event planners, wedding planners, corporate event organizers, itinerary planners, travel planners',
    };

    const contextDescriptions = partnerTypes.map(type => partnerTypeContext[type] || type).join('; ');

    const systemPrompt = `You are an expert LinkedIn targeting specialist specializing in the travel, hospitality, and wellness industries. Your task is to generate accurate, specific keywords and industries for LinkedIn targeting based on partner types.

For each partner type combination, generate:
1. KEYWORDS: Job titles and professional roles that are SPECIFIC and ACCURATE for finding decision-makers in those partner types. These should be real LinkedIn job titles commonly used.
2. INDUSTRIES: Relevant industries that match the partner types. These should be actual LinkedIn industry categories.

IMPORTANT:
- Keywords must be SPECIFIC to the partner types (e.g., for "Hotels" use "Hotel Manager", "Director of Revenue", "General Manager", not generic "CEO")
- Different partner type combinations should generate DIFFERENT keywords
- Industries should be relevant (e.g., "Hospitality", "Travel & Tourism", "Wellness & Fitness")
- Return a JSON object with "keywords" (array of 4-6 strings) and "industries" (array of 1-3 strings)

Example for "Hotels":
{
  "keywords": ["Hotel Manager", "Director of Revenue", "General Manager", "Director of Sales", "Revenue Manager"],
  "industries": ["Hospitality", "Hotels & Resorts"]
}

Example for "Advisors":
{
  "keywords": ["Travel Advisor", "Luxury Travel Consultant", "Travel Specialist", "Concierge Manager"],
  "industries": ["Travel & Tourism", "Luxury Goods & Jewelry"]
}`;

    const userPrompt = `Generate accurate LinkedIn targeting keywords and industries for these partner types: ${partnerTypes.join(', ')}.

Context:
${contextDescriptions}

Generate SPECIFIC keywords (job titles) and relevant industries for these exact partner types. Make sure the keywords are accurate and commonly found on LinkedIn profiles for these industries. Return a JSON object with "keywords" and "industries" arrays.`;

    try {
      const response = await this.makeCompletion(systemPrompt, userPrompt, {
        temperature: 0.8,
        maxTokens: 400,
      });

      const content = response.choices[0]?.message?.content?.trim();
      if (!content) {
        throw new Error('No response from AI');
      }

      // Try to parse JSON object from response
      let result: { keywords: string[]; industries: string[] } = { keywords: [], industries: [] };
      try {
        // Remove markdown code blocks if present
        const cleaned = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
        result = JSON.parse(cleaned);
      } catch {
        // If JSON parsing fails, try to extract from text
        const keywordMatch = content.match(/keywords?[:\s]*\[(.*?)\]/is);
        const industryMatch = content.match(/industries?[:\s]*\[(.*?)\]/is);
        
        if (keywordMatch) {
          result.keywords = keywordMatch[1]
            .split(',')
            .map(k => k.replace(/["'\[\]]/g, '').trim())
            .filter(k => k.length > 0);
        }
        if (industryMatch) {
          result.industries = industryMatch[1]
            .split(',')
            .map(i => i.replace(/["'\[\]]/g, '').trim())
            .filter(i => i.length > 0);
        }
      }

      // Fallback keywords based on partner types
      const fallbackKeywords: Record<string, string[]> = {
        'Advisors': ['Travel Advisor', 'Luxury Travel Consultant', 'Travel Specialist', 'Concierge Manager'],
        'DMCs': ['Destination Manager', 'Tour Operator', 'DMC Director', 'Travel Operations Manager'],
        'Hotels': ['Hotel Manager', 'Director of Revenue', 'General Manager', 'Director of Sales'],
        'Retreats': ['Retreat Director', 'Wellness Program Manager', 'Retreat Coordinator', 'Wellness Director'],
        'Planners': ['Event Planner', 'Wedding Planner', 'Corporate Event Manager', 'Travel Planner'],
      };

      const fallbackIndustries: Record<string, string[]> = {
        'Advisors': ['Travel & Tourism', 'Luxury Goods & Jewelry'],
        'DMCs': ['Travel & Tourism', 'Leisure, Travel & Tourism'],
        'Hotels': ['Hospitality', 'Hotels & Resorts'],
        'Retreats': ['Wellness & Fitness', 'Alternative Medicine'],
        'Planners': ['Events Services', 'Travel & Tourism'],
      };

      // Use fallback if AI didn't generate enough
      if (result.keywords.length < 4) {
        const combinedFallback = partnerTypes.flatMap(type => fallbackKeywords[type] || []);
        result.keywords = [...new Set([...result.keywords, ...combinedFallback])].slice(0, 6);
      }

      if (result.industries.length === 0) {
        const combinedIndustries = partnerTypes.flatMap(type => fallbackIndustries[type] || []);
        result.industries = [...new Set(combinedIndustries)].slice(0, 3);
      }

      // Ensure minimum counts
      if (result.keywords.length < 4) {
        result.keywords = result.keywords.concat(['Manager', 'Director', 'Coordinator', 'Specialist']).slice(0, 6);
      }
      if (result.industries.length === 0) {
        result.industries = ['Travel & Tourism', 'Hospitality'];
      }

      // Track usage
      await this.trackUsage(tenantId);

      return {
        keywords: result.keywords.slice(0, 6),
        industries: result.industries.slice(0, 3),
      };
    } catch (error: any) {
      console.error('Generate keywords error:', error);
      
      // Return fallback based on partner types
      const fallbackKeywords: Record<string, string[]> = {
        'Advisors': ['Travel Advisor', 'Luxury Travel Consultant', 'Travel Specialist', 'Concierge Manager'],
        'DMCs': ['Destination Manager', 'Tour Operator', 'DMC Director', 'Travel Operations Manager'],
        'Hotels': ['Hotel Manager', 'Director of Revenue', 'General Manager', 'Director of Sales'],
        'Retreats': ['Retreat Director', 'Wellness Program Manager', 'Retreat Coordinator', 'Wellness Director'],
        'Planners': ['Event Planner', 'Wedding Planner', 'Corporate Event Manager', 'Travel Planner'],
      };

      const fallbackIndustries: Record<string, string[]> = {
        'Advisors': ['Travel & Tourism', 'Luxury Goods & Jewelry'],
        'DMCs': ['Travel & Tourism', 'Leisure, Travel & Tourism'],
        'Hotels': ['Hospitality', 'Hotels & Resorts'],
        'Retreats': ['Wellness & Fitness', 'Alternative Medicine'],
        'Planners': ['Events Services', 'Travel & Tourism'],
      };

      const combinedKeywords = partnerTypes.flatMap(type => fallbackKeywords[type] || []);
      const combinedIndustries = partnerTypes.flatMap(type => fallbackIndustries[type] || []);

      return {
        keywords: [...new Set(combinedKeywords)].slice(0, 6),
        industries: [...new Set(combinedIndustries)].slice(0, 3),
      };
    }
  }

  /**
   * Utility delay function
   */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

export const aiService = new AIService();
