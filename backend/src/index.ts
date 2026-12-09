import 'dotenv/config';
import { createApp } from './app';
import { prisma } from './prisma';
import { main as seedDatabase } from '../prisma/seed';

const PORT = Number(process.env.PORT || 4000);
const app = createApp();

async function start() {
  try {
    const productCount = await prisma.product.count();
    if (productCount === 0) {
      console.log('Empty database detected — seeding initial data...');
      await seedDatabase();
    }
  } catch (err) {
    console.error('Auto-seed check failed:', err);
  }

  app.listen(PORT, () => {
    console.log(`Worli Dairy Backend listening on http://localhost:${PORT}`);
  });
}

start();
