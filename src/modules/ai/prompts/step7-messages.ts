/**
 * Step 7: AI Message Generation Prompts
 * 
 * These prompts generate personalized messages for prospects who:
 * - Status = "ACCEPTED_REQUEST"
 * - Channel = "Linkedin"
 * - Has Profile Analysis
 * - Replied? = No
 * 
 * Message Requirements:
 * - Start with FirstName, (comma, then line break)
 * - Generous white space (double line breaks between paragraphs)
 * - Humor - Make them LOL
 * - PhD-level soul scan - Mirror what they're proud of
 * - AI Signal - Mention "quiet-growth systems" or similar
 * - Meta loop-line - Soft close like "If this made you laugh and feel slightly seen..."
 * - Calendar link - https://calendar.app.google/SUn4gkDY7eQoty7v7
 */

// Calendar link constant
const CALENDAR_LINK = 'https://calendar.app.google/SUn4gkDY7eQoty7v7';

export interface Step7ProspectData {
  firstName: string;
  lastName: string;
  fullName: string;
  headline?: string;
  company?: string;
  position?: string;
  location?: string;
  profileSummary?: string;  // AI-generated profile analysis
  painPoints?: string[];    // Extracted pain points
  interests?: string[];     // Extracted interests
}

/**
 * Message 1.1 - First Message (Main Opener)
 * Sent immediately or shortly after connection acceptance
 * 
 * Purpose: Make them laugh, feel understood, and curious
 */
export function step7Message1Prompt(data: Step7ProspectData): string {
  const profileContext = buildProfileContext(data);
  
  return `You are a world-class LinkedIn outreach copywriter who writes messages that make people laugh AND feel deeply seen. Your messages have a 40%+ response rate because they're genuinely delightful.

PROSPECT INFORMATION:
${profileContext}

WRITE A FIRST MESSAGE (Message 1.1) following these EXACT rules:

FORMAT REQUIREMENTS:
1. Start with: "${data.firstName}," (their name + comma, then a line break)
2. Use generous white space - double line breaks between paragraphs
3. Keep total length between 100-180 words
4. NO bullet points or dashes - flowing prose only
5. NO emojis unless absolutely natural

CONTENT REQUIREMENTS:
1. HUMOR (Required) - Include at least one line that would make them literally laugh or smile. Be witty, not cheesy.

2. PHD-LEVEL SOUL SCAN (Required) - Show you deeply understand:
   - What they've built or accomplished
   - What they're probably proud of (that others overlook)
   - The subtle challenges of their specific role

3. AI/GROWTH SIGNAL (Required) - Naturally weave in a reference to:
   - "Quiet-growth systems" or "systems that compound"
   - OR: "AI-assisted [something relevant to them]"
   - OR: "Automating the unsexy parts of [their domain]"

4. META LOOP-LINE (Required) - End with a soft, self-aware close like:
   - "If this made you laugh and feel slightly seen, let's chat..."
   - "If you're thinking 'how does this stranger know my life'..."
   - "If this resonated (or at least didn't make you cringe)..."

5. CALENDAR CTA (Required) - Include this link naturally:
   ${CALENDAR_LINK}

EXAMPLE STRUCTURE:
---
${data.firstName},

[Observation about their profile that shows you actually read it - with humor]

[Deeper insight about what they're building/doing - the soul scan]

[How quiet-growth systems or AI connects to their world]

[Meta loop-line + calendar link]
---

NOW WRITE THE MESSAGE. Return ONLY the message text, nothing else:`;
}

/**
 * Message 2 - Follow-up if No Response (3-4 days later)
 * 
 * Purpose: Light bump, add new value, stay human
 */
export function step7Message2Prompt(data: Step7ProspectData): string {
  const profileContext = buildProfileContext(data);
  
  return `You are a world-class LinkedIn outreach copywriter. You're writing a FOLLOW-UP message (3-4 days after the first message got no response).

PROSPECT INFORMATION:
${profileContext}

WRITE A FOLLOW-UP MESSAGE (Message 2) following these EXACT rules:

FORMAT REQUIREMENTS:
1. Start with: "${data.firstName}," (their name + comma, then a line break)
2. Use generous white space - double line breaks
3. Keep it SHORT: 60-100 words max
4. NO bullet points - conversational prose only

CONTENT REQUIREMENTS:
1. DON'T be passive-aggressive about them not responding
2. DON'T say "just following up" or "circling back"
3. DO add something NEW:
   - A relevant insight about their industry
   - A compliment about something specific they posted/did
   - A quick thought that shows you're still thinking about their work

4. LIGHT HUMOR - One small moment of wit

5. SOFT CLOSE - End with low-pressure option:
   - "No pressure either way"
   - "If timing's off, no worries"
   - "Happy to just be a LinkedIn friend if that's more your speed"

EXAMPLE STRUCTURE:
---
${data.firstName},

[Quick, friendly opener - NOT "following up"]

[New value/insight/compliment - something fresh]

[Soft close with zero pressure]
---

NOW WRITE THE MESSAGE. Return ONLY the message text, nothing else:`;
}

/**
 * Message 3 - Final Follow-up with Soft Offer/Link
 * 
 * Purpose: Last touch, clear value prop, graceful exit
 */
export function step7Message3Prompt(data: Step7ProspectData): string {
  const profileContext = buildProfileContext(data);
  
  return `You are a world-class LinkedIn outreach copywriter. You're writing a FINAL follow-up message. This is the last attempt - make it count while staying classy.

PROSPECT INFORMATION:
${profileContext}

WRITE A FINAL MESSAGE (Message 3) following these EXACT rules:

FORMAT REQUIREMENTS:
1. Start with: "${data.firstName}," (their name + comma, then a line break)
2. Use generous white space - double line breaks
3. Keep it BRIEF: 50-80 words max
4. Conversational, human tone

CONTENT REQUIREMENTS:
1. ACKNOWLEDGE this is your last message (without guilt-tripping)
   - "Last note from me..."
   - "Final thought..."
   - "One last thing before I go quiet..."

2. CLEAR VALUE PROPOSITION - One sentence about what you actually offer:
   - What problem you solve
   - Who you help
   - The outcome they'd get

3. CALENDAR LINK - Include naturally:
   ${CALENDAR_LINK}

4. GRACEFUL EXIT - Close the loop respectfully:
   - "Either way, wishing you well with [their project/role]"
   - "If not now, maybe down the road"
   - "No hard feelings if this isn't your thing"

EXAMPLE STRUCTURE:
---
${data.firstName},

[Last note acknowledgment]

[One-line value prop relevant to them]

[Calendar link]

[Graceful goodbye + good wishes]
---

NOW WRITE THE MESSAGE. Return ONLY the message text, nothing else:`;
}

/**
 * Message 1.2 - Alternative Version (Different Angle)
 * A/B testing alternative with different hook
 */
export function step7Message1Alt1Prompt(data: Step7ProspectData): string {
  const profileContext = buildProfileContext(data);
  
  return `You are a world-class LinkedIn outreach copywriter. Write an ALTERNATIVE first message with a DIFFERENT approach than the standard opener.

PROSPECT INFORMATION:
${profileContext}

WRITE AN ALTERNATIVE MESSAGE (Version 1.2) following these rules:

APPROACH: Lead with a CONTRARIAN OBSERVATION or INDUSTRY TRUTH
- Start with something unexpected about their field
- Challenge conventional wisdom in their space
- Make a bold (but defensible) claim

FORMAT:
1. Start with: "${data.firstName}," + line break
2. 100-150 words
3. Double line breaks between paragraphs

CONTENT:
1. Hook with contrarian insight about their industry/role
2. Connect it to something specific in their profile
3. Reference quiet-growth systems or AI automation
4. Meta loop-line + calendar link: ${CALENDAR_LINK}

Return ONLY the message text:`;
}

/**
 * Message 1.3 - Alternative Version (Question Lead)
 */
export function step7Message1Alt2Prompt(data: Step7ProspectData): string {
  const profileContext = buildProfileContext(data);
  
  return `You are a world-class LinkedIn outreach copywriter. Write an ALTERNATIVE first message that LEADS WITH A QUESTION.

PROSPECT INFORMATION:
${profileContext}

WRITE AN ALTERNATIVE MESSAGE (Version 1.3) following these rules:

APPROACH: Lead with a THOUGHT-PROVOKING QUESTION
- Ask something they've probably thought about but rarely discuss
- Make it specific to their role/company
- Not a yes/no question - something that sparks reflection

FORMAT:
1. Start with: "${data.firstName}," + line break
2. 100-150 words
3. Double line breaks between paragraphs

CONTENT:
1. Open with the provocative question
2. Brief context on why you're asking (shows you did research)
3. Connect to systems/automation in their domain
4. Soft CTA + calendar link: ${CALENDAR_LINK}

Return ONLY the message text:`;
}

/**
 * Message 1.4 - Alternative Version (Story/Analogy)
 */
export function step7Message1Alt3Prompt(data: Step7ProspectData): string {
  const profileContext = buildProfileContext(data);
  
  return `You are a world-class LinkedIn outreach copywriter. Write an ALTERNATIVE first message using a STORY or ANALOGY approach.

PROSPECT INFORMATION:
${profileContext}

WRITE AN ALTERNATIVE MESSAGE (Version 1.4) following these rules:

APPROACH: Use a MINI-STORY or UNEXPECTED ANALOGY
- Start with a brief, relatable scenario or comparison
- Something from outside their industry that illuminates something in it
- Make them think "huh, I never thought of it that way"

FORMAT:
1. Start with: "${data.firstName}," + line break
2. 120-180 words
3. Double line breaks between paragraphs

CONTENT:
1. Open with the story/analogy (2-3 sentences max)
2. Bridge to their specific situation
3. The insight about their work
4. Quiet-growth/automation signal
5. Meta loop + calendar: ${CALENDAR_LINK}

Return ONLY the message text:`;
}

/**
 * Build profile context string for AI prompts
 */
function buildProfileContext(data: Step7ProspectData): string {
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
 * System prompt for Step 7 message generation
 */
export const STEP7_SYSTEM_PROMPT = `You are an expert LinkedIn outreach specialist who writes messages that:
1. Feel genuinely human and personalized
2. Make people laugh or smile
3. Show deep understanding of the recipient's world
4. Never feel salesy or templated
5. Have unusually high response rates (30-40%)

Your style is:
- Conversational, not corporate
- Witty, not try-hard
- Insightful, not generic
- Confident, not desperate

You understand that the best cold outreach makes people feel SEEN, not targeted.`;

export { CALENDAR_LINK };

