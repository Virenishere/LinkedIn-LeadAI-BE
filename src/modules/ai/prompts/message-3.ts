/**
 * Message 3 Prompt Template
 * Final follow-up message (typically 7 days after Message 2)
 */

interface MessageData {
  firstName: string;
  company?: string;
  position?: string;
  tone?: string;
  previousMessages?: string[];
}

export function message3Prompt(data: MessageData): string {
  const toneGuide =
    data.tone === 'CASUAL'
      ? 'casual and friendly'
      : data.tone === 'FRIENDLY'
      ? 'warm and approachable'
      : 'professional and respectful';

  const previousContext = data.previousMessages?.length
    ? `\n\nPrevious messages:\nMessage 1: "${data.previousMessages[0] || 'N/A'}"\nMessage 2: "${data.previousMessages[1] || 'N/A'}"`
    : '';

  return `Write a final follow-up LinkedIn message (Message #3) to ${data.firstName} who works as ${data.position || 'a professional'} at ${data.company || 'their company'}.

Tone: ${toneGuide}${previousContext}

Guidelines:
- Keep it under 100 words
- Be respectful of their time
- Offer a clear, simple value proposition
- Include a soft CTA (call-to-action)
- Make it easy for them to respond
- If no response, gracefully close the loop
- NO pressure or guilt

Write the message now:`;
}
