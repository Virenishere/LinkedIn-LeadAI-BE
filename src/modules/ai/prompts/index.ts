/**
 * AI Prompt Templates
 * Central export for all prompt templates
 */

export { profileAnalysisPrompt } from './profile-analysis.js';
export { message1Prompt } from './message-1.js';
export { message2Prompt } from './message-2.js';
export { message3Prompt } from './message-3.js';

// Step 7: Advanced message generation prompts
export {
  step7Message1Prompt,
  step7Message2Prompt,
  step7Message3Prompt,
  step7Message1Alt1Prompt,
  step7Message1Alt2Prompt,
  step7Message1Alt3Prompt,
  STEP7_SYSTEM_PROMPT,
  CALENDAR_LINK,
  type Step7ProspectData,
} from './step7-messages.js';

// Welcome message for accepted connections
export {
  welcomeMessagePrompt,
  WELCOME_MESSAGE_SYSTEM_PROMPT,
  DEFAULT_WELCOME_PROMPT,
  type WelcomeMessageProspectData,
} from './welcome-message.js';
