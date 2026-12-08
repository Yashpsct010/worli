import { prisma as defaultPrisma } from '../prisma';
import { PrismaClient } from '@prisma/client';

export async function getAppSettings(db: PrismaClient = defaultPrisma) {
  return db.appSettings.upsert({
    where: { id: 'singleton' },
    create: {
      id: 'singleton',
      orderCutoffTime: '20:00',
      riderLockoutTime: '07:00',
    },
    update: {},
  });
}
