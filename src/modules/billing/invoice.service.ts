import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';

export async function generateInvoice(data: {
  sessionId: string;
  email: string;
  amount: number;
  currency: string;
}) {
  const invoiceId = `INV-${Date.now()}`;
  const dir = path.join(process.cwd(), 'invoices');

  if (!fs.existsSync(dir)) fs.mkdirSync(dir);

  // PDF
  const pdfPath = path.join(dir, `${invoiceId}.pdf`);
  const doc = new PDFDocument();
  doc.pipe(fs.createWriteStream(pdfPath));
  doc.fontSize(22).text('Invoice', { align: 'center' });
  doc.moveDown();
  doc.fontSize(14).text(`Invoice ID: ${invoiceId}`);
  doc.text(`Email: ${data.email}`);
  doc.text(`Amount: $${(data.amount / 100).toFixed(2)}`);
  doc.text(`Currency: ${data.currency.toUpperCase()}`);
  doc.text(`Date: ${new Date().toDateString()}`);
  doc.end();

  // CSV
  const csvPath = path.join(dir, `${invoiceId}.csv`);
  fs.writeFileSync(
    csvPath,
    `Invoice ID,Email,Amount,Currency\n${invoiceId},${data.email},${data.amount / 100},${data.currency}`,
  );

  return { pdfPath, csvPath };
}
