import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';

const ses = new SESClient({
  region: process.env.AWS_SES_REGION,
  credentials: {
    accessKeyId: process.env.AWS_SES_ACCESS_KEY!,
    secretAccessKey: process.env.AWS_SES_SECRET_KEY!,
  },
});

async function sendSignupEmail(to: string, signupUrl: string, signupToken: string, userId: string) {
  const html = `
    <h2>Welcome to Yogesh's App 🎉</h2>
    <p>Your account is almost ready.</p>
    <p><strong>User ID:</strong> ${userId}</p>
    <p><strong>Signup Token:</strong> ${signupToken}</p>
    <a href="${signupUrl}">${signupUrl}</a>
    <p>This link expires in 24 hours.</p>
  `;

  const params = {
    Source: process.env.EMAIL_FROM!,
    Destination: { ToAddresses: [to] },
    Message: {
      Subject: { Data: 'Complete Your Signup' },
      Body: { Html: { Data: html } },
    },
  };

  await ses.send(new SendEmailCommand(params));
}

export default sendSignupEmail;
