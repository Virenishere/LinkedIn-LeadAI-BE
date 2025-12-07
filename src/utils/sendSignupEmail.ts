// src/utils/sendSignupEmail.ts
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';

const ses = new SESClient({
  region: process.env.AWS_REGION || 'ap-south-1',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
  },
});

export default async function sendSignupEmail(
  to: string,
  signupUrl: string,
  signupToken: string,
  userId?: string,
) {
  // If SES is not configured — helpful in local dev
  if (!process.env.AWS_ACCESS_KEY_ID) {
    console.log('⚠ SES not configured. Email log:');
    console.log('To:', to);
    console.log('Url:', signupUrl);
    return;
  }

  const html = `
    <h2>Complete Your Signup</h2>
    <p>Click below to finish creating your account:</p>
    <a href="${signupUrl}" style="color:#4f46e5;">${signupUrl}</a>
    <br/><br/>
    <p>If you didn’t request this, you can ignore this email.</p>
  `;

  const text = `Complete Signup:\n${signupUrl}`;

  const command = new SendEmailCommand({
    Source: process.env.SES_FROM!,
    Destination: {
      ToAddresses: [to],
    },
    Message: {
      Subject: { Charset: 'UTF-8', Data: 'Complete Your Signup' },
      Body: {
        Text: { Charset: 'UTF-8', Data: text },
        Html: { Charset: 'UTF-8', Data: html },
      },
    },
  });

  await ses.send(command);

  console.log('📧 SES Email sent to:', to);
}
