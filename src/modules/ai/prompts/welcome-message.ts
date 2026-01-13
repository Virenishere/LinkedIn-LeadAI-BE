/**
 * Welcome Message Prompt Template
 * 
 * Used to generate personalized welcome messages for newly accepted connections.
 * Takes the prospect's profile data and a custom prompt template to create
 * a message that feels personal and relevant.
 */

export interface WelcomeMessageProspectData {
  firstName: string;
  lastName: string;
  fullName: string;
  headline?: string;
  company?: string;
  position?: string;
  location?: string;
  summary?: string;
  profileSummary?: string;  // AI-generated profile analysis
  painPoints?: string[];    // Extracted pain points
  interests?: string[];     // Extracted interests
}

/**
 * Default welcome message prompt (used when no custom prompt is provided)
 */
const DEFAULT_WELCOME_PROMPT = `You are a professional LinkedIn outreach specialist. Write a warm, personalized welcome message for someone who just accepted your connection request.

The message should:
- Thank them for connecting
- Reference something specific from their profile (role, company, or headline)
- Be friendly but professional
- Keep it brief (under 100 words)
- End with a soft conversation starter or question
- NOT be salesy or pushy
- NOT include any calendar links in the first message`;

/**
 * Build profile context string for AI prompts
 */
function buildProfileContext(data: WelcomeMessageProspectData): string {
  let context = `Name: ${data.fullName}
First Name: ${data.firstName}`;

  if (data.position) {
    context += `\nPosition: ${data.position}`;
  }
  
  if (data.company) {
    context += `\nCompany: ${data.company}`;
  }
  
  if (data.headline) {
    context += `\nHeadline: ${data.headline}`;
  }
  
  if (data.location) {
    context += `\nLocation: ${data.location}`;
  }

  if (data.summary) {
    context += `\n\nProfile Summary: ${data.summary}`;
  }
  
  if (data.profileSummary) {
    context += `\n\nPROFILE ANALYSIS:\n${data.profileSummary}`;
  }
  
  if (data.painPoints && data.painPoints.length > 0) {
    context += `\n\nIDENTIFIED PAIN POINTS:\n${data.painPoints.map(p => `- ${p}`).join('\n')}`;
  }
  
  if (data.interests && data.interests.length > 0) {
    context += `\n\nINTERESTS & GOALS:\n${data.interests.map(i => `- ${i}`).join('\n')}`;
  }
  
  return context;
}

/**
 * Generate the welcome message prompt
 * 
 * @param data - Prospect profile data
 * @param customPrompt - Optional custom prompt template from the automation
 * @returns The complete prompt to send to the AI
 */
export function welcomeMessagePrompt(data: WelcomeMessageProspectData, customPrompt?: string): string {
  const profileContext = buildProfileContext(data);
  
  // Use custom prompt if provided, otherwise use default
  const basePrompt = customPrompt?.trim() || DEFAULT_WELCOME_PROMPT;
  
  return `${basePrompt}

PROSPECT INFORMATION:
${profileContext}

FORMAT REQUIREMENTS:
1. Start with: "${data.firstName}," (their name + comma, then a line break)
2. Use generous white space - double line breaks between paragraphs
3. Keep total length between 50-100 words
4. Be conversational, not formal

NOW WRITE THE MESSAGE. Return ONLY the message text, nothing else:`;
}

/**
 * System prompt for welcome message generation
 */
export const WELCOME_MESSAGE_SYSTEM_PROMPT = `You are an expert at writing personalized LinkedIn messages that feel genuine and human. 

Your messages:
- Feel like they're from a real person, not a template
- Reference specific details from the recipient's profile
- Are warm but professional
- Never feel like cold outreach or sales pitches
- Create natural conversation starters

You understand that the best first messages make people feel appreciated for connecting, not targeted for a sale.`;

export { DEFAULT_WELCOME_PROMPT };

