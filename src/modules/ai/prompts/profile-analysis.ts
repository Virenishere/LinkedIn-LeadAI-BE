/**
 * Profile Analysis Prompt Template - "Soul Scan" Version
 * 
 * Generates AI prompts for deeply analyzing LinkedIn profiles to understand:
 * - Their TONE and VOICE (how they communicate)
 * - Their WORLDVIEW (what they believe in)
 * - Their ESSENCE (what makes them brilliant beyond their job title)
 * - Their professional context
 * - Personalization hooks for soulful outreach
 */

interface ProfileData {
  firstName: string;
  lastName: string;
  fullName: string;
  headline?: string | undefined;
  location?: string | undefined;
  company?: string | undefined;
  position?: string | undefined;
  summary?: string | undefined;        // Profile summary from Sales Nav
  jobDescription?: string | undefined; // Job description from profile
}

export function profileAnalysisPrompt(profile: ProfileData): string {
  // Build the profile section with all available data
  let profileSection = `Name: ${profile.fullName}
Position: ${profile.position || 'Not specified'}
Company: ${profile.company || 'Not specified'}
Headline: ${profile.headline || 'Not specified'}
Location: ${profile.location || 'Not specified'}`;

  // Add summary if available
  if (profile.summary) {
    profileSection += `\nProfile Summary: ${profile.summary}`;
  }

  // Add job description if available
  if (profile.jobDescription) {
    profileSection += `\nJob Description: ${profile.jobDescription}`;
  }

  return `You are performing a "Soul Scan" — a deep reading of this person's LinkedIn presence to understand not just what they DO, but who they ARE.

${profileSection}

Based on this profile, decode the following:

1. **TONE & VOICE** (How they communicate)
   - Are they formal/casual, poetic/precise, witty/serious?
   - What energy do they project? (e.g., confident, humble, visionary, pragmatic)
   - How might they like to be addressed?

2. **WORLDVIEW & VALUES** (What they believe in)
   - What seems to matter most to them beyond work?
   - What principles or beliefs might drive them?
   - What kind of impact do they seem to want to make?

3. **THEIR BRILLIANCE** (What makes them special - NOT just their job)
   - What unique perspective or gift do they bring?
   - What about them is quietly impressive?
   - What would make them feel truly *seen*?

4. **EMOTIONAL HOOKS** (How to connect deeply)
   - What might they be secretly proud of?
   - What challenges might resonate with them?
   - What kind of recognition would light them up?

5. **PERSONALIZATION GEMS**
   - Specific phrases from their profile worth mirroring
   - Interests that could spark genuine conversation
   - Metaphors or references that would resonate

Format your response as:

Summary: [2-3 sentences capturing their ESSENCE, not just their job]

Tone: [1 word tone label] - [Brief description of how they communicate]

Worldview: [What they seem to believe in and value]

Brilliance: [What makes them special beyond their title]

Pain Points:
- [Challenge they likely face - be specific]
- [Something that might frustrate them]
- [Growth area they might care about]

Interests:
- [What genuinely excites them]
- [What they might want to be known for]
- [What conversations would light them up]

Soul Hook: [One line that would make them feel deeply understood]`;
}

/**
 * Extended profile analysis for high-value prospects
 * Provides deeper analysis for important leads
 */
export function extendedProfileAnalysisPrompt(profile: ProfileData & {
  recentPosts?: string[];
  connectionCount?: number;
  recommendations?: number;
}): string {
  const basePrompt = profileAnalysisPrompt(profile);
  
  let additionalContext = '';
  
  if (profile.recentPosts && profile.recentPosts.length > 0) {
    additionalContext += `\n\nRecent LinkedIn Posts:\n${profile.recentPosts.slice(0, 3).map((p, i) => `${i + 1}. ${p}`).join('\n')}`;
  }
  
  if (profile.connectionCount) {
    additionalContext += `\nConnection Count: ${profile.connectionCount}`;
  }
  
  if (profile.recommendations) {
    additionalContext += `\nRecommendations: ${profile.recommendations}`;
  }

  if (additionalContext) {
    return basePrompt.replace(
      'Based on this profile',
      `Additional Context:${additionalContext}\n\nBased on this profile`
    );
  }

  return basePrompt;
}
