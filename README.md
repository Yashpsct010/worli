# Worli Dairy — Daily Milk Subscription App

A full-stack daily milk & dairy subscription platform with three roles (**Consumer**, **Rider**, and **Admin**) sharing one hosted backend, built with **React Native (Expo)**, **Node.js + TypeScript + Prisma**, and **React + Vite**.

---

## 1. Test Logins (Mock OTP: `123456`)

| Role | Account State | Login (Phone) | OTP |
| :--- | :--- | :--- | :--- |
| **Consumer** | Active subscription, ₹1,200 wallet balance, 6-day streak, 7 days history | `9800000001` | `123456` |
| **Consumer** | New account with no subscription | `9800000002` | `123456` |
| **Rider** | Has today's morning route assigned (Indiranagar) | `9700000001` | `123456` |
| **Admin** | Full operational access (Web Admin Panel) | `9900000001` | `123456` |

---

## 2. Architecture Overview

- **`backend/` (Single Source of Truth):** Node.js + Express + TypeScript + Prisma ORM. Enforces all IST (`Asia/Kolkata`) cutoffs (8:00 PM order cutoff, 7:00 AM rider lockout), idempotent wallet transactions, Razorpay order creation & HMAC-SHA256 verification, server-side offer evaluation, and streak/milestone rewards.
- **`apps/mobile/` (Expo React Native):** Unified Consumer & Rider app. Consumer manages subscriptions, skips/pauses, add-ons, calendar, and Razorpay test-mode wallet recharges. Rider views hub load summary, ordered stops, Google Maps navigation, GPS/photo proof of delivery, and queues actions offline via `AsyncStorage` + `NetInfo` auto-sync.
- **`apps/admin/` (React + Vite Web Panel):** Live route progress, Tomorrow's Demand Sheet (+ CSV export), Products CRUD, Customers & manual wallet adjustments, Riders & route assignment, Offers & usage analytics, Complaints queue, and configurable IST cutoff/lockout settings.

---

## 3. Local Setup & Running

### Backend
```bash
cd backend
cp .env.example .env
npm install
npx prisma generate
npx prisma db push
npm run seed
npm run dev       # http://localhost:4000
npm test          # Runs Vitest unit & E2E tests
```

### Web Admin Panel
```bash
cd apps/admin
npm install
npm run dev       # http://localhost:5173
```

### Mobile App (Expo)
```bash
cd apps/mobile
npm install
npx expo start
```
> Set `EXPO_PUBLIC_API_URL` to your hosted backend URL before building the Android APK with `eas build -p android --profile preview`.

---

## 4. Assumptions, Scope Cuts & Streak Policy

- **Vacation Pause & Streak Policy:** A scheduled vacation pause **freezes** the customer's delivery streak (neither increments nor resets it), because customers shouldn't be penalized for planned travel. Only an un-paused failed delivery (`NOT_DELIVERED`) resets the streak.
- **Intentional Scope Cuts:**
  - Real SMS OTP gateway replaced with fixed mock OTP (`123456`).
  - Push notifications (FCM/APNs) replaced with in-app status banners.
  - Empty glass bottle return counts, COD cash collection, rider stop reordering, and referral/tier levels were cut to keep the core subscription, offline sync, and payment flows rock-solid.

---

## 5. Business Questions

### 1. A customer taps "skip tomorrow" at 8:05 PM, 5 minutes after cutoff. What should the app do, and why?
The app must lock tomorrow's delivery and clearly inform the customer that because the 8:00 PM IST procurement cutoff has passed, their skip will apply starting the **day after tomorrow**. Allowing skips after 8:00 PM would leave the dairy with already-procured, perishable milk that cannot be resold the next morning, directly causing wastage and rider route churn.

### 2. A rider marks a stop Not delivered. What should happen to the customer's wallet, the unsold milk, and the customer's notifications?
- **Wallet:** ₹0 is deducted (customer is never charged for an undelivered order).
- **Unsold milk:** The rider returns the sealed unit to the hub at shift end; operations logs it as hub return inventory (usable for same-day curd/paneer conversion or local counter sale before spoilage).
- **Notifications:** The customer immediately sees `NOT_DELIVERED` with the specific reason (e.g., `gate locked`) on their calendar and receives an alert prompting them to update delivery instructions or raise a dispute if needed.

### 3. A rider marks a stop Delivered while offline at 6:55 AM, and the phone syncs at 7:20 AM, after the lockout. How does your system decide whether to accept it, without trusting the phone's clock blindly?
The server checks three conditions together: (1) `clientActionAt` is before 7:00 AM IST, (2) valid proof of delivery (GPS coordinates or photo) was captured at the time, and (3) the sync arrives within a bounded **30-minute grace window** (by 7:30 AM IST). Genuine dead-zone deliveries sync cleanly, while arbitrary clock-spoofing hours later is rejected.

### 4. Beyond adding up subscriptions, how would you estimate tomorrow's demand more accurately?
Combine confirmed subscriptions with a 14-day rolling buffer model that adjusts for: (a) **new sign-up conversion rate** (trial users joining before 8:00 PM), (b) **day-of-week seasonality** (weekend curd/paneer spikes vs. weekday milk), (c) **festival/holiday calendars** (higher ghee/paneer demand, lower office-area milk), and (d) historical last-minute pre-cutoff skip rates.

### 5. Milk spoils within hours. Which feature in your app does most to reduce wastage?
The **8:00 PM IST nightly order cutoff + locked Tomorrow's Demand Sheet**. By freezing skips, vacation pauses, and add-ons before morning procurement and packing begin, the dairy procures exact quantities rather than guessing and over-packing routes.

### 6. Which single metric would you put at the top of the admin home screen, and why?
**Pending Stops (before 7:00 AM IST lockout)**. During the 5:00–7:00 AM window, operations has zero margin for delay—knowing how many stops remain open lets the ops manager spot a stalled rider early and reassign stops before the 7:00 AM lockout turns them into missed deliveries.

### 7. Which offer or game mechanic in your app will do most to keep customers subscribed, and how do you stop people abusing it?
The **Delivery Streak + Milestone Rewards (7/30/90 days)** paired with **Recharge Bonus offers**. Milestones create loss aversion—customers keep their wallet funded and avoid impulsive cancellations to protect their streak. Abuse (multi-account farming for new-subscriber ₹1 milk) is mitigated by enforcing `maxUsesPerUser` on the server, tying uniqueness to verified phone numbers, delivery address/GPS coordinates, and device fingerprints.

### 8. What did you cut, and what would you build next with one more week?
We cut FCM push notifications, empty glass bottle tracking, COD collection, rider stop reordering, and referral tiers. With one more week, we would build **empty glass bottle return tracking** (critical for unit economics and sustainability in Bengaluru), **FCM delivery alerts**, and **route optimization with drag-and-drop stop reordering**.

---

## 6. AI Tool Usage Disclosure
AI coding assistance was used to scaffold boilerplate TypeScript/React Native components, Prisma schema definitions, and Vitest test suites. All business logic (IST cutoff/lockout rules, idempotent wallet transactions, Razorpay verification, and offline sync) was reviewed, tested, and verified via automated unit and E2E tests.
