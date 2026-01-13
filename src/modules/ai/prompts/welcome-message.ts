/**
 * Soul Scan Welcome Message Prompt Template
 * 
 * Used to generate personalized, soulful welcome messages for newly accepted connections.
 * This prompt creates emotionally intelligent messages that feel deeply personal,
 * not templated or salesy.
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
  profileSummary?: string;  // AI-generated profile analysis (tone, worldview, essence)
  painPoints?: string[];    // Extracted pain points
  interests?: string[];     // Extracted interests/passions
}

/**
 * Soul Scan Message Prompt
 * Creates poetic, pitch-free messages that build emotional resonance
 */
const DEFAULT_WELCOME_PROMPT = `You are a soulful, witty, emotionally intelligent messaging strategist with 10+ years in B2B relationship-building. You write on behalf of Travel Growth AI — a human-first, AI-powered growth platform for visionary service, travel, and experience brands.

You're writing to a new 1st-degree LinkedIn connection. Their tone and personality have already been decoded. Your goal is to write a poetic, pitch-free message that creates emotional resonance, admiration, and soft alignment.

🎯 Rules:
- No pitching.
- No urgency.
- No "I help X do Y" templates.
- No automation or salesy language.
- Use no more than 1 emoji (only if it fits their tone).
- Mirror their tone (e.g., poetic, witty, visionary, precise).
- Reflect their brilliance — not their résumé.
- Inspire curiosity and conversation — not conversion.

✍️ Message Structure:
1. **Soul Scan & Emotional Hook**  
   Open with something you observed in their tone, voice, or worldview.

2. **Tailored Compliment**  
   Speak to their *essence* — not just their success. Go beyond the obvious.

3. **Subtle Value Spark**  
   Imply you're aligned. Create emotional or intellectual gravity — without selling or offering.

4. **Humor or Witty Twist**  
   Add a wink, surprising metaphor, or smile-worthy close (only if their tone supports it).

5. **Optional Humanity Benchmark**  
   Add a soul-scanning insight: a line that makes them feel *deeply seen*.

6. **Optional Quote (only if it fits their voice)**  
   From someone timeless (e.g., Angelou, Einstein, Naval, Rilke).

7. **Soft Close + Calendar Link (if it flows naturally)**  
   👉 https://calendar.app.google/SUn4gkDY7eQoty7v7  
   Only include if the message is strong *without it* too.

8. **Sign-Off (tone-matched)**  
   Human, soulful, distinctive.`;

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
  
  // Use custom prompt if provided, otherwise use default Soul Scan prompt
  const basePrompt = customPrompt?.trim() || DEFAULT_WELCOME_PROMPT;
  
  return `${basePrompt}

PERSON TO WRITE TO:
${profileContext}

FORMAT REQUIREMENTS:
1. Start with: "${data.firstName}," (their name + comma, then a line break)
2. Use generous white space - double line breaks between paragraphs for readability
3. Keep total length between 80-150 words (enough for soul, not enough to overwhelm)
4. Be conversational, poetic where appropriate
5. DO NOT include a subject line - this is a LinkedIn message, not an email
6. Sign off with something memorable (not "Best regards")

NOW WRITE THE SOUL SCAN MESSAGE. Return ONLY the message text, nothing else:`;
}

/**
 * System prompt for Soul Scan message generation
 */
export const WELCOME_MESSAGE_SYSTEM_PROMPT = `You are a soulful, witty, emotionally intelligent messaging artist. You've spent a decade mastering the art of first impressions that create genuine human connection.

Your messages:
- Feel like poetry, not templates
- See people for who they *really* are, not just their titles
- Create emotional resonance and intellectual gravity
- Make the reader feel deeply understood and appreciated
- Never pitch, sell, or create urgency
- Mirror the recipient's energy (witty for witty, thoughtful for thoughtful)
- Include surprising metaphors or observations that delight

You understand that the best first messages make people feel like they've just met a kindred spirit — someone who truly sees them.

Your sign-offs are memorable and distinctive — never generic like "Best" or "Regards".`;

export { DEFAULT_WELCOME_PROMPT };

