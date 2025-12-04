import 'dotenv/config';
import express from 'express';
import { prisma } from './db/prisma/client.js';
import { adminLogin, createAdmin } from './modules/auth/admin/admin.controller.js';
const app = express();
const PORT = 8000;

app.get('/', (req, res) => {
  res.send('Server is running');
});

app.use("/auth/admin/login",adminLogin);

// Health check endpoint to test database connection
app.get('/health', async (req, res) => {
  try {
    // Test database connection by running a simple query
    await prisma.$queryRaw`SELECT 1`;

    res.status(200).json({
      status: 'healthy',
      database: 'connected',
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Database connection error:', error);
    res.status(500).json({
      status: 'unhealthy',
      database: 'disconnected',
      error: error instanceof Error ? error.message : 'Unknown error',
      timestamp: new Date().toISOString(),
    });
  }
});

app.listen(PORT, () => {
  console.log(`Server is listening at port http://localhost:${PORT}`);
  console.log(`Health check: http://localhost:${PORT}/health`);
});
