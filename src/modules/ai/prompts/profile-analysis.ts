/**
 * Profile Analysis Prompt Template
 * Generates AI prompts for analyzing LinkedIn profiles
 */

interface ProfileData {
  firstName: string;
  lastName: string;
  fullName: string;
  headline?: string | undefined;
  location?: string | undefined;
  company?: string | undefined;
  position?: string | undefined;
}

export function profileAnalysisPrompt(profile: ProfileData): string {
  return `Analyze this LinkedIn profile and provide insights:

Name: ${profile.fullName}
Position: ${profile.position || 'Not specified'}
Company: ${profile.company || 'Not specified'}
Headline: ${profile.headline || 'Not specified'}
Location: ${profile.location || 'Not specified'}

Please provide:
1. A brief professional summary (2-3 sentences)
2. Potential pain points or challenges they might face (3-5 points)
3. Professional interests or goals (3-5 points)

Format your response as:

Summary: [Your summary here]

Pain Points:
- [Pain point 1]
- [Pain point 2]
- [Pain point 3]

Interests:
- [Interest 1]
- [Interest 2]
- [Interest 3]`;
}
