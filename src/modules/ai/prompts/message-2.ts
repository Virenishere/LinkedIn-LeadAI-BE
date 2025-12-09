/**
 * Message 2 Prompt Template
 * Follow-up message (typically 3-4 days after Message 1)
 */

interface MessageData {
  firstName: string;
  company?: string;
  position?: string;
  tone?: string;
  previousMessages?: string[];
}

export function message2Prompt(data: MessageData): string {
  const toneGuide =
    data.tone === 'CASUAL'
      ? 'casual and friendly'
      : data.tone === 'FRIENDLY'
      ? 'warm and approachable'
      : 'professional and respectful';

  const previousContext = data.previousMessages?.length
    ? `\n\nPrevious message:\n"${data.previousMessages[0]}"`
    : '';

  return `Write a follow-up LinkedIn message (Message #2) to ${data.firstName} who works as ${data.position || 'a professional'} at ${data.company || 'their company'}.

Tone: ${toneGuide}${previousContext}

Guidelines:
- Keep it under 120 words
- Reference the previous message naturally
- Provide value or insight relevant to their role
- Share a resource, tip, or observation
- Keep it helpful, not salesy
- End with an open-ended question

Write the message now:`;
}
