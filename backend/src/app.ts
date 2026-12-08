import express from 'express';
import cors from 'cors';
import authRoutes from './routes/auth';
import consumerRoutes from './routes/consumer';
import riderRoutes from './routes/rider';
import adminRoutes from './routes/admin';
import webhookRoutes from './routes/webhooks';

export function createApp() {
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '5mb' }));

  app.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'worli-dairy-backend', timezone: 'Asia/Kolkata' });
  });

  app.use('/auth', authRoutes);
  app.use('/consumer', consumerRoutes);
  app.use('/rider', riderRoutes);
  app.use('/admin', adminRoutes);
  app.use('/webhooks', webhookRoutes);

  return app;
}
