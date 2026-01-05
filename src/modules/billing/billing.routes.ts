// src/modules/billing/billing.routes.ts
import { Router } from 'express';
import express from 'express';
import { billingController } from './billing.controller.js';
import { prisma } from '../../db/prisma/client.js';
const router = Router();

// PLAN-BASED CHECKOUTS
router.get('/plans', (req, res) => billingController.getActivePlans(req, res));
router.post('/checkout', (req, res) => billingController.createCheckoutSession(req, res));

// STRIPE WEBHOOK (RAW BODY REQUIRED)
router.post('/webhook', express.raw({ type: 'application/json' }), (req, res) =>
  billingController.handleWebhook(req, res),
);

// PAYMENTS
router.get('/payment-details', (req, res) => billingController.getPaymentDetails(req, res));

router.get('/payments', (req, res) => billingController.listPayments(req, res));

router.get('/payments/:id', (req, res) => billingController.getPaymentById(req, res));


// Create invoice - PUBLIC (called after successful payment)
router.post('/create-invoice', (req, res) => billingController.createInvoice(req, res));

// Get invoice by session ID - PUBLIC
router.get('/invoice', (req, res) => billingController.getInvoiceBySession(req, res));

// Get payment details - PUBLIC
router.get('/payment-details', (req, res) => billingController.getPaymentDetails(req, res));

// List payments - PUBLIC or add auth middleware
router.get('/payments', (req, res) => billingController.listPayments(req, res));

// Get payment by ID - PUBLIC or add auth middleware
router.get('/payments/:id', (req, res) => billingController.getPaymentById(req, res));

// Admin: List all invoices
router.get('/admin/invoices', async (_, res) => {
  const invoices = await prisma.invoice.findMany({
    orderBy: { createdAt: 'desc' },
  });
  res.json({ invoices });
});

// Admin: Download invoice files
router.get('/admin/invoices/download/:type/:id', async (req, res) => {
  const { id, type } = req.params;

  const invoice = await prisma.invoice.findUnique({ where: { id } });
  if (!invoice) return res.status(404).json({ message: 'Invoice not found' });

  const filePath = type === 'pdf' ? invoice.pdfPath : invoice.csvPath;

  if (!filePath) {
    return res.status(404).json({ message: 'File not found' });
  }

  res.download(filePath, (err) => {
    if (err) {
      console.error('Download error:', err);
      res.status(500).json({ message: 'Failed to download file' });
    }
  });
});

export default router;
