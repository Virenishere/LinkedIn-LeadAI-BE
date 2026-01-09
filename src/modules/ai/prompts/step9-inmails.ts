/**
 * Step 9: AI InMail Generation Prompts
 * 
 * InMails are special messages you can send to people you're NOT connected with.
 * These prompts generate personalized InMails for Open Profile prospects who:
 * - isOpenProfile = true
 * - Status = "OPEN_PROFILE"
 * - Has LinkedIn URL
 * - Has Profile Analysis
 * - No InMail created yet
 * 
 * Key Differences from Regular Messages:
 * - Has Subject Line (like an email)
 * - Goes to non-connected users
 * - Should be more compelling since they opted-in to receive InMails
 * - Usually higher response rate
 * 
 * Calendar link: https://calendar.app.google/SUn4gkDY7eQoty7v7
 */

// Calendar link constant
const CALENDAR_LINK = 'https://calendar.app.google/SUn4gkDY7eQoty7v7';

export interface Step9ProspectData {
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
  summary?: string;         // Profile summary from LinkedIn
  jobDescription?: string;  // Job description from profile
}

/**
 * InMail Subject Line Generator
 * 
 * Purpose: Generate a catchy, personalized subject line that gets the InMail opened
 */
export function step9InmailSubjectPrompt(data: Step9ProspectData): string {
  const profileContext = buildProfileContext(data);
  
  return `You are a world-class email subject line writer with a 60%+ open rate. You're writing a LinkedIn InMail subject line.

PROSPECT INFORMATION:
${profileContext}

WRITE AN INMAIL SUBJECT LINE following these EXACT rules:

REQUIREMENTS:
1. LENGTH: 5-10 words maximum (subject lines get truncated)
2. PERSONALIZATION: Reference something specific to them (company, role, accomplishment)
3. CURIOSITY GAP: Create intrigue without being clickbait
4. NO SPAM TRIGGERS: Avoid "Quick question", "Opportunity", "Partnership", "Free", etc.

GOOD SUBJECT LINE PATTERNS:
- "[Their company] + [specific insight]" - e.g., "Notion's growth playbook caught my eye"
- "[Their role] + [unexpected angle]" - e.g., "VP Sales who actually closes"
- "[Compliment + hook]" - e.g., "Your podcast episode on hiring was fire"
- "[Shared context]" - e.g., "Fellow [industry] nerd here"
- "[Pattern interrupt]" - e.g., "Not another 'let's connect' message"

BAD SUBJECT LINES TO AVOID:
- "Quick question for you"
- "Partnership opportunity"
- "Let's connect"
- "Thought you'd be interested"
- "Can I pick your brain?"

RETURN ONLY THE SUBJECT LINE (no quotes, no explanation):`;
}

/**
 * InMail Message Body Generator
 * 
 * Purpose: Generate a compelling InMail message that gets a response
 */
export function step9InmailMessagePrompt(data: Step9ProspectData): string {
  const profileContext = buildProfileContext(data);
  
  return `You are a world-class LinkedIn InMail copywriter. Your InMails have a 35%+ response rate because they feel personal, valuable, and human.

PROSPECT INFORMATION:
${profileContext}

IMPORTANT: This is an INMAIL to someone you're NOT connected with. They've opted into receiving InMails (Open Profile), which means they're generally receptive to thoughtful outreach.

WRITE AN INMAIL MESSAGE following these EXACT rules:

FORMAT REQUIREMENTS:
1. Start with: "${data.firstName}," (their name + comma, then a line break)
2. Use generous white space - double line breaks between paragraphs
3. Keep total length between 120-200 words
4. NO bullet points - flowing, conversational prose
5. NO emojis

CONTENT REQUIREMENTS:

1. HOOK (First 2 sentences) - Critical since they'll see this in preview:
   - Specific reference to their profile/work/company
   - Shows you're not mass-messaging
   - Creates curiosity

2. PHD-LEVEL SOUL SCAN (Required):
   - Demonstrate you understand their world
   - Reference something specific they've accomplished
   - Show insight into their role's challenges

3. VALUE PROPOSITION (Required):
   - What you can help with (relevant to their role)
   - Be specific, not vague
   - Reference AI/automation/growth systems naturally

4. SOCIAL PROOF (Optional but powerful):
   - Briefly mention similar people you've helped
   - Or a relevant insight from your experience

5. SOFT CTA (Required):
   - Don't be pushy since you're not connected
   - Offer value or conversation, not a hard sell
   - Include calendar link naturally: ${CALENDAR_LINK}

TONE:
- Confident but not arrogant
- Personal but professional
- Curious about them, not just pitching
- Like reaching out to a potential friend at a conference

EXAMPLE STRUCTURE:
---
${data.firstName},

[Hook - specific observation about their profile/company that shows research]

[Soul scan - deeper insight about their role/challenges/accomplishments]

[Value prop - how you might be relevant to them, tied to AI/growth/systems]

[Soft CTA - low pressure invitation to connect or chat + calendar link]
---

NOW WRITE THE INMAIL MESSAGE. Return ONLY the message text, nothing else:`;
}

/**
 * InMail Follow-up Subject (for 7-day no-reply scenario)
 */
export function step9InmailFollowUpSubjectPrompt(data: Step9ProspectData): string {
  return `You are writing a FOLLOW-UP InMail subject line. The prospect didn't respond to the first InMail after 7 days.

PROSPECT: ${data.fullName}
COMPANY: ${data.company || 'Unknown'}
ROLE: ${data.position || data.headline || 'Unknown'}

REQUIREMENTS:
1. 5-8 words maximum
2. Reference the previous message indirectly
3. Add something NEW (not "following up")
4. Create fresh curiosity

GOOD FOLLOW-UP SUBJECT PATTERNS:
- "[Something new] since we last spoke"
- "Thought of you when I saw [relevant thing]"
- "[Quick observation about their space]"
- "One more thought on [topic]"

BAD FOLLOW-UP SUBJECTS:
- "Following up"
- "Did you see my message?"
- "Checking in"
- "Bumping this up"

RETURN ONLY THE SUBJECT LINE:`;
}

/**
 * InMail Follow-up Message (for 7-day no-reply scenario)
 */
export function step9InmailFollowUpMessagePrompt(data: Step9ProspectData): string {
  const profileContext = buildProfileContext(data);
  
  return `You are writing a FOLLOW-UP InMail message. The prospect didn't respond to your first InMail after 7 days.

PROSPECT INFORMATION:
${profileContext}

WRITE A FOLLOW-UP INMAIL following these rules:

FORMAT:
1. Start with: "${data.firstName}," + line break
2. Keep it SHORT: 60-100 words max
3. Double line breaks between thoughts

CONTENT:
1. DON'T mention they didn't respond
2. DON'T guilt trip or be passive-aggressive
3. DO add something NEW:
   - A relevant insight about their industry
   - Something new you noticed about their company
   - A timely observation

4. ACKNOWLEDGE this is a follow-up subtly:
   - "One more thought..."
   - "Something else came to mind..."
   - "Saw this and thought of our potential chat..."

5. SOFT CLOSE with zero pressure:
   - "No worries if the timing isn't right"
   - "Either way, keep up the great work at [company]"
   - Include calendar link: ${CALENDAR_LINK}

RETURN ONLY THE MESSAGE TEXT:`;
}

/**
 * Build profile context string for AI prompts
 */
function buildProfileContext(data: Step9ProspectData): string {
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
    context += `\n\nLINKEDIN SUMMARY:\n${data.summary}`;
  }
  
  if (data.jobDescription) {
    context += `\n\nJOB DESCRIPTION:\n${data.jobDescription}`;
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
 * System prompt for Step 9 InMail generation
 */
export const STEP9_SYSTEM_PROMPT = `You are an expert LinkedIn InMail specialist who writes messages that:
1. Feel genuinely personal and researched
2. Create curiosity without being clickbait
3. Show deep understanding of the recipient's role and company
4. Never feel like mass-messaging or spam
5. Have unusually high response rates (30-40%)

Your style is:
- Direct but warm
- Professional but human
- Insightful about their world
- Value-forward, not pitch-heavy

You understand that InMails to Open Profiles reach people who've opted-in to being contacted, 
so they're generally receptive to thoughtful, personalized outreach.

Key principles:
- The subject line must earn the open
- The first two sentences must earn the read
- The message body must earn the response
- Always provide value or genuine curiosity`;

export { CALENDAR_LINK };

