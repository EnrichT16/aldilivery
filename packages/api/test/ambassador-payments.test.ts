/**
 * Paying Ambassadors by themselves, on the founder's yes (Anthony, 1 January 2027, ruling 107):
 *
 * 1. The link ties the business to them, and the level follows how many they brought in: 5% for
 *    six months, 7% for twelve from the tenth; a business from the earlier terms keeps twelve.
 * 2. What is ready is put up for payment by itself, at most weekly, and never sent without him.
 * 3. He says yes or no on Ozi's desk; nobody else can say yes, there or on the Referrals page.
 */

import { AMBASSADOR_TERMS_VERSION } from '@aldilivery/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  ambassadorStanding,
  ambassadorSummary,
  creditAmbassadorShares,
  sweepAmbassadorPayments,
} from '../src/services/ambassadors.js';
import { buildTestApp, signUpShopper, STAFF, type TestHarness } from './helpers.js';

const START = new Date('2027-01-04T10:00:00.000Z');
const DAY = 24 * 3_600_000;

let harness: TestHarness;
let ada: Awaited<ReturnType<typeof signUpShopper>>;
let shops = 0;
let people = 0;

beforeEach(async () => {
  harness = await buildTestApp(START, { sendText: async () => {} });
  ada = await signUpShopper(harness, { displayName: 'Ada Obi', phone: '+447700900500' });
  await post(
    '/ambassador/join',
    { termsAgreed: true, termsVersion: AMBASSADOR_TERMS_VERSION },
    ada.authHeader,
  );
  await harness.repository.ambassadors.updateAgreement((await agreement()).id, {
    status: 'approved',
    approvedAt: START,
  });
});

afterEach(async () => {
  await harness.close();
});

function post(url: string, payload: object, headers: Record<string, string> = {}) {
  return harness.app.inject({ method: 'POST', url, payload, headers });
}

const agreement = async () =>
  (await harness.repository.ambassadors.findAgreement('shopper', ada.shopperId))!;

const transfers = () => harness.payments.calls.filter((call) => call.kind === 'transfer');
const waiting = async () =>
  (await harness.repository.ambassadors.listWithdrawalsFor('shopper', ada.shopperId)).filter(
    (row) => row.status === 'waiting_approval',
  );
const matters = async () =>
  (await harness.repository.ownerDesk.listUnsettled()).filter(
    (matter) => matter.kind === 'ambassador_review',
  );

/** An approved restaurant that came through her link and confirmed her. */
async function restaurant(approvedAt = START) {
  shops += 1;
  const shop = await harness.repository.partnerShops.create({
    name: `Mama Joy ${shops}`,
    address: '1 High Street, Gillingham',
    telephone: '',
    about: 'Jollof rice.',
    monthlyPence: 0,
    kind: 'food',
    status: 'approved',
    postcode: 'ME7 1AA',
    agreedDiscountPercent: 20,
    approvedAt,
  });
  return harness.repository.partnerShops.update(shop.id, {
    ambassadorKind: 'shopper',
    ambassadorId: ada.shopperId,
    ambassadorConfirmNeeded: true,
    ambassadorConfirmedAt: approvedAt,
  });
}

/** One £20 takeaway from it: £4 of discount to us. Gives her share, if it earned one. */
async function takeaway(shopId: string, at: Date) {
  people += 1;
  const buyer = await harness.repository.shoppers.create({
    displayName: 'Buyer',
    phone: `+4477009${String(80_000 + people).slice(-5)}`,
    handle: `payer-${people}`,
  });
  const product = await harness.repository.partnerProducts.create({
    partnerShopId: shopId,
    name: 'Jollof rice',
    pricePence: 2000,
    tags: '',
    expiresOn: null,
    photo: null,
    photoType: null,
  });
  const item = await harness.repository.catalogue.create({
    name: 'Jollof rice',
    category: 'From the restaurant',
    estimatedPricePence: 2000,
    source: 'partner_feed',
    externalRef: `partner:${product.id}`,
  });
  const made = await harness.repository.orders.create({
    shopperId: buyer.id,
    status: 'delivered',
    goodsEstimatePence: 2000,
    feePence: 399,
    totalEstimatePence: 2399,
    deliveryAddress: `${people} Canterbury Street, Gillingham ME7 5UH`,
    restaurantShopId: shopId,
    restaurantDiscountPercent: 20,
    items: [{ catalogueItemId: item.id, name: item.name, quantity: 1, estimatedPricePence: 2000 }],
  });
  const delivered = (await harness.repository.orders.update(made.id, { deliveredAt: at }))!;
  const [share] = await creditAmbassadorShares(harness.app.ctx, delivered);
  return share;
}

/** Earnings past their 30 days. */
function ready(amountPence: number) {
  return harness.repository.ambassadors.add({
    ambassadorKind: 'shopper',
    ambassadorId: ada.shopperId,
    kind: 'share',
    partnerShopId: null,
    orderId: null,
    profitPence: 0,
    amountPence,
    availableAt: new Date(harness.now().getTime() - DAY),
    reference: `share:ready:${Math.random()}`,
    recordedBy: null,
    at: new Date(harness.now().getTime() - 31 * DAY),
  });
}

const bank = () =>
  post('/ambassador/bank', {}, { ...ada.authHeader, origin: 'http://localhost:5173' });

async function owner(): Promise<Record<string, string>> {
  await post(
    '/staff/owner',
    { name: 'Anthony', username: 'anthony', password: 'a long password', passcode: '123456#' },
    STAFF,
  );
  const signedIn = await post(
    '/staff/sign-in',
    { username: 'anthony', password: 'a long password', passcode: '123456#', remember: true },
    { 'cf-ipcountry': 'GB' },
  );
  expect(signedIn.statusCode, signedIn.body).toBe(200);
  return { 'x-staff-token': signedIn.json().token as string };
}

async function operationsManager(): Promise<Record<string, string>> {
  const made = (
    await post(
      '/staff/team',
      { name: 'Ngozi', username: 'ngozi', role: 'operations_manager' },
      STAFF,
    )
  ).json() as { password: string };
  const token = (
    await post('/staff/sign-in', { username: 'ngozi', password: made.password })
  ).json().token as string;
  return { 'x-staff-token': token };
}

describe('1. the level', () => {
  it('is 5% for six months from each approval, and 7% for twelve from the tenth business', async () => {
    const first = await restaurant();
    expect((await takeaway(first.id, new Date('2027-07-04T09:00:00.000Z')))?.amountPence).toBe(20);
    expect(await takeaway(first.id, new Date('2027-07-04T10:00:00.000Z'))).toBeUndefined();

    for (let n = 0; n < 8; n += 1) await restaurant();
    expect(await ambassadorStanding(harness.app.ctx, 'shopper', ada.shopperId)).toMatchObject({
      businesses: 9,
      restaurantPercent: 5,
    });
    await restaurant();
    expect(await ambassadorStanding(harness.app.ctx, 'shopper', ada.shopperId)).toMatchObject({
      businesses: 10,
      restaurantPercent: 7,
      level: { months: 12 },
      // A shop's 1% is not touched by the level.
      groceryMultiplier: 1,
    });
    // At ten, every one of them moves up: the first earns again, at 7%, until its twelfth month.
    expect((await takeaway(first.id, new Date('2027-12-04T10:00:00.000Z')))?.amountPence).toBe(28);
    expect(await takeaway(first.id, new Date('2028-01-04T10:00:00.000Z'))).toBeUndefined();
    // What was earned at 5% stays as it was.
    const shares = (await harness.repository.ambassadors.listFor('shopper', ada.shopperId)).filter(
      (entry) => entry.kind === 'share',
    );
    expect(shares.map((entry) => entry.amountPence).sort()).toEqual([20, 28]);
  });

  it('keeps twelve months for a business approved before she agreed to the new terms', async () => {
    const earlier = await restaurant(new Date('2026-12-01T10:00:00.000Z'));
    expect((await takeaway(earlier.id, new Date('2027-11-30T10:00:00.000Z')))?.amountPence).toBe(
      20,
    );
    expect(await takeaway(earlier.id, new Date('2027-12-01T10:00:00.000Z'))).toBeUndefined();
  });

  it('does not count a business that has not confirmed her, or is not approved', async () => {
    const one = await restaurant();
    const two = await restaurant();
    await restaurant();
    await harness.repository.partnerShops.update(one.id, { ambassadorConfirmedAt: null });
    await harness.repository.partnerShops.update(two.id, { status: 'pending' });
    expect((await ambassadorStanding(harness.app.ctx, 'shopper', ada.shopperId)).businesses).toBe(
      1,
    );
  });
});

describe('2. put up by itself', () => {
  it('waits for £10, and for her bank details, and then asks the founder; nothing is sent', async () => {
    await ready(900);
    await bank();
    expect(await sweepAmbassadorPayments(harness.app.ctx)).toBe(0);
    await ready(300);
    expect(await sweepAmbassadorPayments(harness.app.ctx)).toBe(1);
    expect(await waiting()).toEqual([
      expect.objectContaining({
        amountPence: 1200,
        waitingReason: 'The founder approves every payment before it is sent.',
      }),
    ]);
    expect(transfers()).toEqual([]);
    expect(await matters()).toEqual([
      expect.objectContaining({
        options: 'decide',
        summary:
          'Ada Obi has £12.00 of Ambassador earnings ready to be paid. Approve it to send it to their bank.',
      }),
    ]);
    // Held back while it waits, so it can never be paid twice.
    expect(
      (await ambassadorSummary(harness.app.ctx, 'shopper', ada.shopperId)).availablePence,
    ).toBe(0);
  });

  it('asks nothing before she has given her bank details', async () => {
    await ready(1200);
    expect(await sweepAmbassadorPayments(harness.app.ctx)).toBe(0);
    expect(await matters()).toEqual([]);
  });

  it('asks once a week at most, and never while one waits', async () => {
    await bank();
    await ready(1200);
    expect(await sweepAmbassadorPayments(harness.app.ctx)).toBe(1);
    await ready(1500);
    expect(await sweepAmbassadorPayments(harness.app.ctx)).toBe(0);
    const [row] = await waiting();
    await harness.repository.ambassadors.updateWithdrawal(row!.id, { status: 'refused' });
    harness.setNow(new Date(START.getTime() + 6 * DAY));
    expect(await sweepAmbassadorPayments(harness.app.ctx)).toBe(0);
    harness.setNow(new Date(START.getTime() + 8 * DAY));
    expect(await sweepAmbassadorPayments(harness.app.ctx)).toBe(1);
    expect((await waiting())[0]?.amountPence).toBe(2700);
  });

  it('leaves out somebody suspended, or whose terms wait to be agreed', async () => {
    await bank();
    await ready(1200);
    const { id } = await agreement();
    await harness.repository.ambassadors.updateAgreement(id, { status: 'suspended' });
    expect(await sweepAmbassadorPayments(harness.app.ctx)).toBe(0);
    await harness.repository.ambassadors.updateAgreement(id, {
      status: 'approved',
      termsVersion: '2026-11-02',
    });
    expect(await sweepAmbassadorPayments(harness.app.ctx)).toBe(0);
  });
});

describe('3. the founder’s yes', () => {
  async function asked() {
    await bank();
    await ready(1200);
    await sweepAmbassadorPayments(harness.app.ctx);
    return { matter: (await matters())[0]!, withdrawal: (await waiting())[0]! };
  }

  it('sends it to her bank from his desk, and her dashboard says so', async () => {
    const { matter } = await asked();
    const decided = await post(`/staff/desk/${matter.id}`, { choice: 'approve' }, await owner());
    expect(decided.statusCode, decided.body).toBe(200);
    expect(transfers()).toHaveLength(1);
    expect(transfers()[0]!.input).toMatchObject({ amountPence: 1200 });
    const mine = (
      await harness.app.inject({ method: 'GET', url: '/referrals/me', headers: ada.authHeader })
    ).json().ambassador;
    expect(mine).toMatchObject({ paidPence: 1200, availablePence: 0, approvesEveryPayment: true });
    expect(mine.withdrawals[0].words).toBe('£12.00: sent to your bank.');
    // Settled: nothing waits, and it cannot be approved again.
    expect(await matters()).toEqual([]);
    await post(`/staff/desk/${matter.id}`, { choice: 'approve' }, await owner());
    expect(transfers()).toHaveLength(1);
  });

  it('his no sends nothing, and the money stays hers', async () => {
    const { matter } = await asked();
    const decided = await post(`/staff/desk/${matter.id}`, { choice: 'decline' }, await owner());
    expect(decided.statusCode, decided.body).toBe(200);
    expect(transfers()).toEqual([]);
    expect(await waiting()).toEqual([]);
    expect(
      (await ambassadorSummary(harness.app.ctx, 'shopper', ada.shopperId)).availablePence,
    ).toBe(1200);
  });

  it('is his alone: the staff key and the operations manager are refused, in both places', async () => {
    const { matter, withdrawal } = await asked();
    for (const headers of [STAFF, await operationsManager()]) {
      for (const [url, payload] of [
        [`/staff/desk/${matter.id}`, { choice: 'approve' }],
        [`/staff/ambassadors/withdrawals/${withdrawal.id}/approve`, { by: 'Ngozi' }],
      ] as const) {
        const refused = await post(url, payload, headers);
        expect(refused.statusCode, refused.body).toBe(403);
      }
    }
    expect(transfers()).toEqual([]);
    expect(await waiting()).toHaveLength(1);
  });
});
