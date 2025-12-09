/**
 * Message 1 Prompt Template
 * First outreach message after connection is accepted
 */

interface MessageData {
  firstName: string;
  company?: string;
  position?: string;
  tone?: string;
}

export function message1Prompt(data: MessageData): string {
  const toneGuide =
    data.tone === 'CASUAL'
      ? 'casual and friendly'
      : data.tone === 'FRIENDLY'
      ? 'warm and approachable'
      : 'professional and respectful';

  return `Write a personalized LinkedIn message (Message #1) to ${data.firstName} who works as ${data.position || 'a professional'} at ${data.company || 'their company'}.

Tone: ${toneGuide}

Guidelines:
- Keep it under 150 words
- Thank them for connecting
- Show genuine interest in their work
- Mention something specific about their role or company
- End with a soft question or value proposition
- NO generic sales pitches
- NO pushy CTAs

Write the message now:`;
}
