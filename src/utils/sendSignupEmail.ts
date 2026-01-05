// src/utils/sendSignupEmail.ts
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';

const ses = new SESClient({
  region: process.env.AWS_REGION || 'us-east-1',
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
  if (!process.env.AWS_ACCESS_KEY_ID) {
    console.log('⚠ SES not configured. Email log:');
    console.log('To:', to);
    console.log('Url:', signupUrl);
    console.log('Token:', signupToken);
    console.log('UserId:', userId);
    return;
  }

  const html = `
    <h2>Complete Your Signup</h2>

    <p>Click the link below to finish creating your account:</p>
    <p><a href="${signupUrl}">${signupUrl}</a></p>

    <hr />

    <h3>Your Signup Credentials (Developer Debug)</h3>
    <p><b>Signup Token:</b> ${signupToken}</p>
    ${userId ? `<p><b>User ID:</b> ${userId}</p>` : ''}

    <p style="color: #777;">If you didn’t request this, simply ignore this email.</p>
  `;

  const text = `
Complete your signup:
${signupUrl}

Signup Token (debug): ${signupToken}
${userId ? `User ID: ${userId}` : ''}
  `;

  const command = new SendEmailCommand({
    Source: process.env.SES_FROM!,
    Destination: { ToAddresses: [to] },
    Message: {
      Subject: { Data: 'Complete Your Signup' },
      Body: {
        Html: { Data: html },
        Text: { Data: text },
      },
    },
  });

  await ses.send(command);

  console.log('📧 SES Email sent to:', to);
}
