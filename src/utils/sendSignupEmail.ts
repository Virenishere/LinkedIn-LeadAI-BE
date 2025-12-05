import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';

const ses = new SESClient({
  region: process.env.AWS_SES_REGION,
  credentials: {
    accessKeyId: process.env.AWS_SES_ACCESS_KEY!,
    secretAccessKey: process.env.AWS_SES_SECRET_KEY!,
  },
});

export default async function sendSignupEmail(
  to: string,
  signupUrl: string,
  signupToken: string,
  userId: string,
) {
  const apiBase = process.env.API_URL || 'http://localhost:4000';

  const completeSignupEndpoint = `${apiBase}/api/user/complete-signup`;

  const fullBody = `
{
  "token": "${signupToken}",
  "password": "YourPassword123",
  "confirmPassword": "YourPassword123",
  "phone": "9876543210"
}
`;

  const curlCommand = `
curl -X POST "${completeSignupEndpoint}" \\
  -H "Content-Type: application/json" \\
  -d '${fullBody}'
`;

  const html = `
    <h2>Welcome to Yogesh's App 🎉</h2>
    <p>Your account is almost ready. Complete your signup using the details below.</p>

    <h3>🔑 Signup Token</h3>
    <pre>${signupToken}</pre>

    <h3>🧑 User ID</h3>
    <pre>${userId}</pre>

    <h3>🔗 Complete Signup Link</h3>
    <a href="${signupUrl}">${signupUrl}</a>

    <h3>📌 OR Complete Signup Using API</h3>
    <p><strong>POST</strong> ${completeSignupEndpoint}</p>

    <h4>📝 Required JSON Body</h4>
    <pre>${fullBody}</pre>

    <h4>⚡ cURL Example</h4>
    <pre>${curlCommand}</pre>

    <p>This token expires in <strong>24 hours</strong>.</p>
  `;

  const params = {
    Source: process.env.EMAIL_FROM!,
    Destination: { ToAddresses: [to] },
    Message: {
      Subject: { Data: 'Complete Your Signup (Token Included)' },
      Body: { Html: { Data: html } },
    },
  };

  try {
    await ses.send(new SendEmailCommand(params));
    console.log('Signup email sent to:', to);
  } catch (err) {
    console.error('SES Error:', err);
    throw new Error('Email sending failed');
  }
}
