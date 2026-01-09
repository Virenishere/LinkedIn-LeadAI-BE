/**
 * Profile Analysis Prompt Template
 * Step 6: AI Profile Analysis for personalized outreach
 * 
 * Generates AI prompts for analyzing LinkedIn profiles to understand:
 * - What they do
 * - What they care about
 * - Their communication style
 * - Potential pain points
 * - How to personalize outreach
 */

interface ProfileData {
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

export function profileAnalysisPrompt(profile: ProfileData): string {
  // Build the profile section with all available data
  let profileSection = `Name: ${profile.fullName}
Position: ${profile.position || 'Not specified'}
Company: ${profile.company || 'Not specified'}
Headline: ${profile.headline || 'Not specified'}
Location: ${profile.location || 'Not specified'}`;

  // Add summary if available (Step 6 enhancement)
  if (profile.summary) {
    profileSection += `\nProfile Summary: ${profile.summary}`;
  }

  // Add job description if available (Step 6 enhancement)
  if (profile.jobDescription) {
    profileSection += `\nJob Description: ${profile.jobDescription}`;
  }

  return `Analyze this LinkedIn profile and provide detailed insights for personalized outreach:

${profileSection}

Based on this profile, please provide:

1. **Professional Summary** (2-3 sentences)
   - What they do and their expertise
   - Their career focus and current role

2. **Potential Pain Points** (3-5 points)
   - Business challenges they might face in their role
   - Industry-specific problems they likely deal with
   - Common frustrations for someone in their position

3. **Professional Interests & Goals** (3-5 points)
   - What they likely care about professionally
   - Skills or areas they might want to develop
   - Business outcomes they're trying to achieve

4. **Communication Style Hints**
   - Based on their headline and summary, suggest the best tone to use
   - Any personalization hooks for outreach (specific achievements, projects, interests)

Format your response as:

Summary: [Your 2-3 sentence professional summary]

Pain Points:
- [Pain point 1 - be specific to their role/industry]
- [Pain point 2]
- [Pain point 3]
- [Pain point 4 - optional]
- [Pain point 5 - optional]

Interests:
- [Interest/Goal 1]
- [Interest/Goal 2]
- [Interest/Goal 3]
- [Interest/Goal 4 - optional]
- [Interest/Goal 5 - optional]

Personalization Hooks:
- [Specific detail to reference in outreach]
- [Common ground or talking point]
- [Achievement or project to mention]`;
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
