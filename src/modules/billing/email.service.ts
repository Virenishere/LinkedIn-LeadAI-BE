import AWS from 'aws-sdk';
import fs from 'fs';

AWS.config.update({
  region: process.env.AWS_REGION || 'us-east-1',
});

const ses = new AWS.SES();

export async function sendInvoiceEmail(to: string, subject: string, html: string, pdfPath: string) {
  const pdf = fs.readFileSync(pdfPath).toString('base64');

  return ses
    .sendRawEmail({
      RawMessage: {
        Data: Buffer.from(`
From: ${process.env.SES_FROM}
To: ${to}
Subject: ${subject}
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="NextPart"

--NextPart
Content-Type: text/html; charset=UTF-8

${html}

--NextPart
Content-Type: application/pdf;
Content-Disposition: attachment; filename="invoice.pdf"
Content-Transfer-Encoding: base64

${pdf}
--NextPart--
      `),
      },
    })
    .promise();
}
