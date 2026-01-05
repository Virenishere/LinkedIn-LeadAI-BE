import { SESClient, SendRawEmailCommand } from '@aws-sdk/client-ses';
import fs from 'fs';

interface SendInvoiceEmailParams {
  to: string;
  invoiceId: string;
  amount: number;
  currency: string;
  pdfPath: string;
  isAdmin: boolean;
  customerEmail?: string;
}

// Configure AWS SES Client
const sesClient = new SESClient({
  region: process.env.AWS_REGION || 'us-east-1',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
  },
});

// Helper function to create email with attachment
function createRawEmail(params: {
  from: string;
  to: string;
  subject: string;
  html: string;
  pdfPath: string;
  invoiceId: string;
}): string {
  const boundary = `----=_Part_${Date.now()}`;
  const pdfContent = fs.readFileSync(params.pdfPath);
  const pdfBase64 = pdfContent.toString('base64');

  const rawEmail = [
    `From: ${params.from}`,
    `To: ${params.to}`,
    `Subject: ${params.subject}`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    `Content-Type: text/html; charset=UTF-8`,
    `Content-Transfer-Encoding: 7bit`,
    '',
    params.html,
    '',
    `--${boundary}`,
    `Content-Type: application/pdf; name="${params.invoiceId}.pdf"`,
    `Content-Transfer-Encoding: base64`,
    `Content-Disposition: attachment; filename="${params.invoiceId}.pdf"`,
    '',
    pdfBase64,
    '',
    `--${boundary}--`,
  ].join('\r\n');

  return rawEmail;
}

export async function sendInvoiceEmail(params: SendInvoiceEmailParams) {
  const { to, invoiceId, amount, currency, pdfPath, isAdmin, customerEmail } = params;

  const formattedAmount = `${currency.toUpperCase()} $${(amount / 100).toFixed(2)}`;
  const fromEmail = process.env.SES_FROM || 'no-reply@travelgrowth.ai';
  const companyName = 'TravelGrowth.AI';
  const downloadUrl = `${process.env.PUBLIC_URL}/api/v1/billing/admin/invoices/download/pdf`;

  // Email subject based on recipient
  const subject = isAdmin ? `New Payment Received - ${invoiceId}` : `Your Invoice - ${invoiceId}`;

  // Email body based on recipient
  const html = isAdmin
    ? `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
      </head>
      <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
        <div style="max-width: 600px; margin: 0 auto; padding: 20px;">
          <h2 style="color: #2c5aa0; border-bottom: 3px solid #2c5aa0; padding-bottom: 10px;">
            💰 New Payment Received
          </h2>
          <p>A new payment has been successfully processed.</p>
          
          <div style="background-color: #f8f9fa; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #28a745;">
            <table style="width: 100%; border-collapse: collapse;">
              <tr>
                <td style="padding: 8px 0;"><strong>Invoice ID:</strong></td>
                <td style="padding: 8px 0;">${invoiceId}</td>
              </tr>
              <tr>
                <td style="padding: 8px 0;"><strong>Customer Email:</strong></td>
                <td style="padding: 8px 0;">${customerEmail}</td>
              </tr>
              <tr>
                <td style="padding: 8px 0;"><strong>Amount:</strong></td>
                <td style="padding: 8px 0; font-size: 18px; color: #28a745;"><strong>${formattedAmount}</strong></td>
              </tr>
              <tr>
                <td style="padding: 8px 0;"><strong>Date:</strong></td>
                <td style="padding: 8px 0;">${new Date().toLocaleDateString()}</td>
              </tr>
            </table>
          </div>
          
          <p>📎 The invoice is attached to this email for your records.</p>
          
          <hr style="border: none; border-top: 1px solid #ddd; margin: 30px 0;">
          
          <p style="color: #666; font-size: 12px; text-align: center;">
            This is an automated notification from ${companyName}
          </p>
        </div>
      </body>
      </html>
    `
    : `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
      </head>
      <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
        <div style="max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="text-align: center; margin-bottom: 30px;">
            <h1 style="color: #2c5aa0; margin-bottom: 10px;">Thank You! 🎉</h1>
            <p style="font-size: 18px; color: #666;">Your payment has been successfully processed</p>
          </div>
          
          <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 30px; border-radius: 10px; text-align: center; margin: 20px 0;">
            <p style="margin: 0; font-size: 14px; opacity: 0.9;">Amount Paid</p>
            <p style="margin: 10px 0 0 0; font-size: 32px; font-weight: bold;">${formattedAmount}</p>
          </div>
          
          <div style="background-color: #f8f9fa; padding: 20px; border-radius: 8px; margin: 20px 0;">
            <h3 style="margin-top: 0; color: #2c5aa0;">Payment Details</h3>
            <table style="width: 100%; border-collapse: collapse;">
              <tr>
                <td style="padding: 8px 0; border-bottom: 1px solid #dee2e6;"><strong>Invoice ID:</strong></td>
                <td style="padding: 8px 0; border-bottom: 1px solid #dee2e6;">${invoiceId}</td>
              </tr>
              <tr>
                <td style="padding: 8px 0; border-bottom: 1px solid #dee2e6;"><strong>Date:</strong></td>
                <td style="padding: 8px 0; border-bottom: 1px solid #dee2e6;">${new Date().toLocaleDateString()}</td>
              </tr>
              <tr>
                <td style="padding: 8px 0;"><strong>Status:</strong></td>
                <td style="padding: 8px 0; color: #28a745;"><strong>✓ Paid</strong></td>
              </tr>
            </table>
          </div>
          
          <div style="background-color: #e7f3ff; padding: 15px; border-radius: 8px; border-left: 4px solid #2c5aa0; margin: 20px 0;">
            <p style="margin: 0;">📎 <strong>Your invoice is attached</strong> to this email for your records.</p>
          </div>
          
          <p style="margin-top: 30px;">If you have any questions about this payment, please don't hesitate to contact our support team.</p>
          
          <div style="text-align: center; margin-top: 40px; padding-top: 20px; border-top: 1px solid #ddd;">
            <p style="color: #666; font-size: 12px; margin: 5px 0;">
              This is an automated email from ${companyName}
            </p>
            <p style="color: #999; font-size: 11px; margin: 5px 0;">
              Please do not reply directly to this message
            </p>
          </div>
        </div>
      </body>
      </html>
    `;

  try {
    // Create raw email with PDF attachment
    const rawEmail = createRawEmail({
      from: `"${companyName}" <${fromEmail}>`,
      to: to,
      subject: subject,
      html: html,
      pdfPath: pdfPath,
      invoiceId: invoiceId,
    });

    // Send email via SES
    const command = new SendRawEmailCommand({
      RawMessage: {
        Data: Buffer.from(rawEmail),
      },
    });

    const response = await sesClient.send(command);
    console.log(`✅ Invoice email sent to ${to}. MessageId: ${response.MessageId}`);

    return {
      success: true,
      messageId: response.MessageId,
    };
  } catch (error) {
    console.error(`❌ Failed to send invoice email to ${to}:`, error);
    throw error;
  }
}
