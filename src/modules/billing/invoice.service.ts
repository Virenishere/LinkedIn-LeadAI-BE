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

  // Create directory if it doesn't exist
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // Generate PDF
  const pdfPath = path.join(dir, `${invoiceId}.pdf`);
  // Cast to any to avoid PDFKit type issues (custom props like y, moveTo, etc.)
  const doc: any = new PDFDocument({ margin: 50 } as any);

  doc.pipe(fs.createWriteStream(pdfPath));

  // Header
  doc.fontSize(24).text('INVOICE', { align: 'center' }).moveDown();

  // Company Info
  doc
    .fontSize(10)
    .text(process.env.COMPANY_NAME || 'TravelGrowth.AI', { align: 'left' })
    .text(process.env.COMPANY_ADDRESS || 'Your Company Address', { align: 'left' })
    .text(process.env.COMPANY_EMAIL || 'contact@travelgrowth.ai', { align: 'left' })
    .moveDown();

  // Invoice Details
  doc
    .fontSize(12)
    .text(`Invoice Number: ${invoiceId}`, { align: 'left' })
    .text(`Date: ${new Date().toLocaleDateString()}`, { align: 'left' })
    .text(`Session ID: ${data.sessionId}`, { align: 'left' })
    .moveDown(2);

  // Bill To Section
  doc.fontSize(12).text('Bill To:', { underline: true } as any).fontSize(10).text(data.email).moveDown(2);

  // Items Table Header
  doc
    .fontSize(12)
    .text('Description', 50, doc.y, { continued: true, width: 250 } as any)
    .text('Amount', 350, doc.y, { align: 'right' } as any)
    .moveDown(0.5);

  // Draw line
  doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke().moveDown();

  // Item
  doc
    .fontSize(10)
    .text('Payment Processing Service', 50, doc.y, { continued: true, width: 250 } as any)
    .text(`${data.currency.toUpperCase()} $${(data.amount / 100).toFixed(2)}`, 350, doc.y, {
      align: 'right',
    } as any)
    .moveDown(2);

  // Total
  doc
    .fontSize(12)
    .text('Total:', 50, doc.y, { continued: true, width: 250 } as any)
    .text(`${data.currency.toUpperCase()} $${(data.amount / 100).toFixed(2)}`, 350, doc.y, {
      align: 'right',
      bold: true,
    } as any)
    .moveDown(3);

  // Footer
  doc
    .fontSize(9)
    .text('Thank you for your business!', { align: 'center' } as any)
    .moveDown()
    .fontSize(8)
    .text('This is a computer-generated invoice. No signature required.', {
      align: 'center',
      color: 'gray',
    } as any);

  doc.end();

  // Generate CSV
  const csvPath = path.join(dir, `${invoiceId}.csv`);
  const csvContent = [
    'Invoice ID,Email,Amount,Currency,Date,Session ID',
    `${invoiceId},${data.email},${(data.amount / 100).toFixed(2)},${data.currency.toUpperCase()},${new Date().toISOString()},${data.sessionId}`,
  ].join('\n');

  fs.writeFileSync(csvPath, csvContent);

  return { pdfPath, csvPath, invoiceId };
}
