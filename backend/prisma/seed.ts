import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { addDaysIST, getISTDateString } from '../src/utils/ist';
import { syncStopsForDate } from '../src/services/routeService';

const prisma = new PrismaClient();

export async function main() {
  console.log('Seeding Worli Dairy database...');

  // Clean existing data in dependency order
  await prisma.complaint.deleteMany();
  await prisma.offerUsage.deleteMany();
  await prisma.offer.deleteMany();
  await prisma.razorpayOrder.deleteMany();
  await prisma.walletTransaction.deleteMany();
  await prisma.deliveryStop.deleteMany();
  await prisma.addonOrder.deleteMany();
  await prisma.subscriptionOverride.deleteMany();
  await prisma.subscription.deleteMany();
  await prisma.streak.deleteMany();
  await prisma.user.deleteMany();
  await prisma.product.deleteMany();
  await prisma.appSettings.deleteMany();

  const today = getISTDateString();
  const tomorrow = addDaysIST(today, 1);

  await prisma.appSettings.create({
    data: {
      id: 'singleton',
      orderCutoffTime: '20:00',
      riderLockoutTime: '07:00',
    },
  });

  // 7 Products (>= 6 required)
  const products = await Promise.all([
    prisma.product.create({
      data: {
        name: 'Cow Milk',
        unit: '500 ml',
        pricePaise: 6000,
        category: 'MILK',
        description: 'Farm-fresh pasteurized cow milk in glass bottle',
        isActive: true,
      },
    }),
    prisma.product.create({
      data: {
        name: 'Buffalo Milk',
        unit: '500 ml',
        pricePaise: 7000,
        category: 'MILK',
        description: 'Rich, creamy full-fat buffalo milk',
        isActive: true,
      },
    }),
    prisma.product.create({
      data: {
        name: 'A2 Desi Cow Milk',
        unit: '500 ml',
        pricePaise: 8500,
        category: 'MILK',
        description: 'Single-origin Hallikar A2 milk',
        isActive: true,
      },
    }),
    prisma.product.create({
      data: {
        name: 'Fresh Curd',
        unit: '400 g',
        pricePaise: 4500,
        category: 'CURD',
        description: 'Thick, probiotic-rich homestyle dahi',
        isActive: true,
      },
    }),
    prisma.product.create({
      data: {
        name: 'Malai Paneer',
        unit: '200 g',
        pricePaise: 9500,
        category: 'PANEER',
        description: 'Soft fresh paneer made every morning',
        isActive: true,
      },
    }),
    prisma.product.create({
      data: {
        name: 'Pure Cultured Ghee',
        unit: '500 ml',
        pricePaise: 48000,
        category: 'GHEE',
        description: 'Bilona-churned aromatic cow ghee',
        isActive: true,
      },
    }),
    prisma.product.create({
      data: {
        name: 'Table Butter',
        unit: '100 g',
        pricePaise: 6000,
        category: 'BUTTER',
        description: 'Lightly salted cultured dairy butter',
        isActive: true,
      },
    }),
  ]);

  const [cowMilk, buffaloMilk, a2Milk, curd, paneer] = products;

  // Admin
  await prisma.user.create({
    data: {
      role: 'ADMIN',
      phone: '9900000001',
      name: 'Ops Manager (Admin)',
      email: 'admin@worlidairy.in',
      address: 'Worli Dairy Hub, Indiranagar, Bengaluru',
    },
  });

  // 2 Riders
  const rider1 = await prisma.user.create({
    data: {
      role: 'RIDER',
      phone: '9700000001',
      name: 'Ramesh Kumar',
      address: 'Indiranagar Hub',
    },
  });

  const rider2 = await prisma.user.create({
    data: {
      role: 'RIDER',
      phone: '9700000002',
      name: 'Suresh Gowda',
      address: 'Koramangala Hub',
    },
  });

  // 20 Customers
  const bengaluruAddresses = [
    '100 Feet Rd, Indiranagar, Bengaluru',
    '12th Main Rd, HAL 2nd Stage, Indiranagar, Bengaluru',
    '6th Block, Koramangala, Bengaluru',
    '4th Block, Koramangala, Bengaluru',
    'Sector 2, HSR Layout, Bengaluru',
    '3rd Block, Jayanagar, Bengaluru',
    'CMH Road, Indiranagar, Bengaluru',
    '80 Feet Rd, Koramangala, Bengaluru',
    '1st Stage, BTM Layout, Bengaluru',
    'Domlur Layout, Bengaluru',
  ];

  const instructionsList = [
    'Hang bag on the gate',
    'Leave at the door, do not ring bell',
    'Ring bell once and leave on shoe rack',
    'Hand over to security guard',
  ];

  const customers = [];

  // Customer 1: Active subscription, wallet balance, running 6-day streak, 7 days history
  const activeConsumer = await prisma.user.create({
    data: {
      role: 'CONSUMER',
      phone: '9800000001',
      name: 'Ananya Sharma',
      address: '42, 12th Main Rd, Indiranagar, Bengaluru',
      lat: 12.9716,
      lng: 77.6412,
      deliveryInstructions: 'Hang bag on the gate',
      walletBalancePaise: 120000, // ₹1,200
      assignedRiderId: rider1.id,
      routeOrder: 1,
    },
  });
  customers.push(activeConsumer);

  // Customer 2: New account with no subscription
  const newConsumer = await prisma.user.create({
    data: {
      role: 'CONSUMER',
      phone: '9800000002',
      name: 'Vikram Nair',
      address: '18, 6th Block, Koramangala, Bengaluru',
      lat: 12.9352,
      lng: 77.6245,
      deliveryInstructions: 'Leave at the door',
      walletBalancePaise: 0,
      assignedRiderId: rider2.id,
      routeOrder: 1,
    },
  });
  customers.push(newConsumer);

  // Remaining 18 customers
  for (let i = 3; i <= 20; i++) {
    const rider = i % 2 === 1 ? rider1 : rider2;
    const c = await prisma.user.create({
      data: {
        role: 'CONSUMER',
        phone: `98000000${String(i).padStart(2, '0')}`,
        name: `Customer ${i}`,
        address: `${10 + i}, ${bengaluruAddresses[i % bengaluruAddresses.length]}`,
        lat: 12.93 + i * 0.002,
        lng: 77.61 + i * 0.002,
        deliveryInstructions: instructionsList[i % instructionsList.length],
        walletBalancePaise: (400 + i * 50) * 100,
        assignedRiderId: rider.id,
        routeOrder: Math.ceil(i / 2),
      },
    });
    customers.push(c);
  }

  // Create subscriptions for customers (except Customer 2 who is new with no subscription)
  const eightDaysAgo = addDaysIST(today, -8);

  await prisma.subscription.create({
    data: {
      userId: activeConsumer.id,
      productId: cowMilk.id,
      quantity: 2,
      frequency: 'DAILY',
      weekdays: '[]',
      startDate: eightDaysAgo,
      status: 'ACTIVE',
    },
  });

  await prisma.streak.create({
    data: {
      userId: activeConsumer.id,
      currentStreak: 6,
      longestStreak: 6,
      lastDeliveredDate: addDaysIST(today, -1),
      claimedMilestones: '[]',
    },
  });

  // Initial wallet credit for activeConsumer
  await prisma.walletTransaction.create({
    data: {
      userId: activeConsumer.id,
      type: 'CREDIT',
      direction: 'IN',
      amountPaise: 204000,
      description: 'Initial wallet recharge via Razorpay Test Mode',
      idempotencyKey: `seed_init:${activeConsumer.id}`,
    },
  });

  // Subscriptions for customers 3..20
  const subProducts = [cowMilk, buffaloMilk, a2Milk, curd, paneer];
  for (let i = 2; i < customers.length; i++) {
    const c = customers[i];
    const prod = subProducts[i % subProducts.length];
    const freq = i % 5 === 0 ? 'ALTERNATE_DAYS' : 'DAILY';
    await prisma.subscription.create({
      data: {
        userId: c.id,
        productId: prod.id,
        quantity: (i % 2) + 1,
        frequency: freq,
        weekdays: '[]',
        startDate: eightDaysAgo,
        status: 'ACTIVE',
      },
    });

    await prisma.streak.create({
      data: {
        userId: c.id,
        currentStreak: 5,
        longestStreak: 5,
        lastDeliveredDate: addDaysIST(today, -1),
        claimedMilestones: '[]',
      },
    });
  }

  // 7 days of historical deliveries (-7 .. -1)
  for (let dayOffset = -7; dayOffset <= -1; dayOffset++) {
    const dateStr = addDaysIST(today, dayOffset);
    for (let i = 0; i < customers.length; i++) {
      if (i === 1) continue; // newConsumer has no history
      const c = customers[i];
      const isMissed = i === 4 && dayOffset === -2; // one realistic missed delivery
      const items = [
        {
          productId: i === 0 ? cowMilk.id : subProducts[i % subProducts.length].id,
          name: i === 0 ? cowMilk.name : subProducts[i % subProducts.length].name,
          unit: i === 0 ? cowMilk.unit : subProducts[i % subProducts.length].unit,
          quantity: i === 0 ? 2 : (i % 2) + 1,
          pricePaise: i === 0 ? cowMilk.pricePaise : subProducts[i % subProducts.length].pricePaise,
          source: 'SUBSCRIPTION',
        },
      ];
      const totalPaise = items.reduce((s, x) => s + x.pricePaise * x.quantity, 0);

      await prisma.deliveryStop.create({
        data: {
          deliveryDate: dateStr,
          customerId: c.id,
          riderId: c.assignedRiderId!,
          routeOrder: c.routeOrder,
          itemsJson: JSON.stringify(items),
          totalPaise,
          instructions: c.deliveryInstructions,
          status: isMissed ? 'NOT_DELIVERED' : 'DELIVERED',
          reason: isMissed ? 'gate locked' : null,
          proofLat: c.lat,
          proofLng: c.lng,
          deliveredAt: isMissed ? null : new Date(),
          idempotencyKey: `seed_stop:${dateStr}:${c.id}`,
        },
      });

      if (!isMissed && i === 0) {
        await prisma.walletTransaction.create({
          data: {
            userId: c.id,
            type: 'DEBIT',
            direction: 'OUT',
            amountPaise: totalPaise,
            description: `Milk delivery on ${dateStr}`,
            idempotencyKey: `seed_debit:${dateStr}:${c.id}`,
          },
        });
      }
    }
  }

  // Generate today's & tomorrow's stops so Rider routes are ready immediately
  await syncStopsForDate(today);
  await syncStopsForDate(tomorrow);

  // 2 Offers
  await prisma.offer.createMany({
    data: [
      {
        title: '₹100 Bonus on ₹2,000 Recharge',
        description: 'Get ₹100 extra wallet credit when you recharge ₹2,000 or more via UPI/Card.',
        type: 'RECHARGE_BONUS',
        valuePaise: 10000,
        minRechargePaise: 200000,
        eligibility: 'ALL',
        startDate: addDaysIST(today, -30),
        endDate: addDaysIST(today, 90),
        maxUsesPerUser: 3,
        isActive: true,
      },
      {
        title: 'First 7 Days Milk at ₹1 (New Subscribers)',
        description: 'New subscribers get Cow Milk 500 ml at ₹1 on their first subscription.',
        type: 'NEW_SUBSCRIBER_FLAT_PRICE',
        valuePaise: 100,
        minRechargePaise: 0,
        eligibility: 'NEW_SUBSCRIBER',
        startDate: addDaysIST(today, -30),
        endDate: addDaysIST(today, 90),
        maxUsesPerUser: 7,
        isActive: true,
      },
    ],
  });

  console.log('Seed completed successfully!');
}

if (require.main === module) {
  main()
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
