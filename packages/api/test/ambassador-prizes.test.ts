/**
 * Top Ambassador of the month (Anthony, 2 November 2026, ruling 91) and the bonuses for each
 * restaurant (1 January 2027, ruling 107), each proved against the real services with the memory repository and the fake clock:
 *
 * 1. The month's decision: the most confirmed, ordering businesses wins; ties by who got there
 *    first; at least two; a business confirmed last month, or one with no order, does not count.
 * 2. The bar: paid only when Ozi's net income from Ambassador-brought businesses reaches £125;
 *    below it, the decision is kept, nobody is paid, and the dashboard says so plainly.
 * 3. The sweep on the hourly timer is idempotent, and the prize sits under the 30-day hold.
 * 4. The restaurant bonuses at the 5th and 20th paid order, postponed by a refund, once each.
 * 5. The dashboard words, with nobody else's count and no company figure.
 * 6. The terms version bump forces every Ambassador to agree again before withdrawing.
 * 7. The owner's view, and the owner alone.
 */

import { AMBASSADOR_TERMS_VERSION, TERMS_CHANGED_WORDS } from '@aldilivery/core';
import { afterEach, describe, expect, it } from 'vitest';

import type { Order } from '../src/domain.js';
import {
  ambassadorPrizesForVoice,
  decideMonth,
  monthTakings,
  prizePanel,
  restaurantProgress,
  sweepAmbassadorPrizes,
} from '../src/services/ambassador-prizes.js';
import { ambassadorSummary, creditAmbassadorShares } from '../src/services/ambassadors.js';
import { buildTestApp, signUpShopper, STAFF, type TestHarness } from './helpers.js';

let harness: TestHarness;

afterEach(async () => {
  await harness?.close();
});

/** 2 November 2026, 10am UK. */
const START = new Date('2026-11-02T10:00:00.000Z');
/** The 1st of December, just after midnight UK: November is over. */
const DECEMBER = new Date('2026-12-01T01:00:00.000Z');
const DAY = 24 * 3_600_000;

async function build(at = START) {
  harness = await buildTestApp(at, {
    sendText: async () => {},
  });
}

function get(url: string, headers: Record<string, string> = {}) {
  return harness.app.inject({ method: 'GET', url, headers });
}

function post(url: string, payload: object, headers: Record<string, string> = {}) {
  return harness.app.inject({ method: 'POST', url, payload, headers });
}

let people = 0;

/** An approved Ambassador, a Shopper, on the current terms unless an older version is given. */
async function ambassador(name: string, termsVersion = AMBASSADOR_TERMS_VERSION) {
  people += 1;
  const shopper = await signUpShopper(harness, {
    displayName: name,
    phone: `+447700${String(900_000 + people)}`,
  });
  const joined = await post(
    '/ambassador/join',
    { termsAgreed: true, termsVersion: AMBASSADOR_TERMS_VERSION },
    shopper.authHeader,
  );
  expect(joined.statusCode, joined.body).toBe(200);
  const agreement = (await harness.repository.ambassadors.findAgreement(
    'shopper',
    shopper.shopperId,
  ))!;
  await harness.repository.ambassadors.updateAgreement(agreement.id, {
    status: 'approved',
    approvedAt: harness.now(),
    termsVersion,
  });
  return { ...shopper, kind: 'shopper' as const, id: shopper.shopperId };
}

let shops = 0;

/**
 * An approved grocery shop partner, tied to this Ambassador and confirmed by the business at
 * `confirmedAt` (its own code, services/ambassador-protection.ts).
 */
async function confirmedShop(
  who: { id: string },
  confirmedAt: Date,
  kind: 'shop' | 'food' = 'shop',
) {
  shops += 1;
  const joined = await post('/partner/join', {
    name: kind === 'food' ? `Mama Joy ${shops}` : `Corner Shop ${shops}`,
    kind,
    about: 'Good things.',
    address: '12 High Street, Gillingham',
    postcode: 'ME7 1AA',
    hours: 'Monday to Saturday 7am to 5pm',
    contactName: 'Bola',
    mobile: `07700 900 ${String(700 + shops)}`,
    email: `shop${shops}@example.com`,
    username: `cornershop${shops}`,
    password: 'a-long-enough-password',
    termsAgreed: true,
  });
  expect(joined.statusCode, joined.body).toBe(201);
  const shopId = (joined.json() as { shop: { id: string } }).shop.id;
  return harness.repository.partnerShops.update(shopId, {
    status: 'approved',
    approvedAt: confirmedAt,
    ambassadorKind: 'shopper',
    ambassadorId: who.id,
    ambassadorConfirmNeeded: true,
    ambassadorConfirmedAt: confirmedAt,
  });
}

/**
 * A paid, delivered order of one £60 thing from this shop at `at`, with the Ambassador's share
 * recorded as a delivery records it. Ozi's net on it (ruling 91): the fee less the Runner's
 * five pounds (£1.99), the item charges (£5.50), less the processor (£1.21 on £66.99) and the
 * Ambassador's share (6p): £6.22.
 */
const NET_PER_ORDER = 699 - 500 + 550 - 121 - 6;

async function order(shopId: string, at: Date, pricePence = 6000): Promise<Order> {
  const product = await harness.repository.partnerProducts.create({
    partnerShopId: shopId,
    name: 'Thing',
    pricePence,
    tags: '',
    expiresOn: null,
    photo: null,
    photoType: null,
  });
  const item = await harness.repository.catalogue.create({
    name: 'Thing',
    category: 'From the shop',
    estimatedPricePence: pricePence,
    source: 'partner_feed',
    externalRef: `partner:${product.id}`,
  });
  people += 1;
  const buyer = await harness.repository.shoppers.create({
    displayName: 'Buyer',
    phone: `+4477009${String(70_000 + people).slice(-5)}`,
    handle: `buyer-${people}`,
  });
  const made = await harness.repository.orders.create({
    shopperId: buyer.id,
    status: 'delivered',
    goodsEstimatePence: pricePence,
    feePence: 699,
    totalEstimatePence: pricePence + 699,
    deliveryAddress: `${people} Canterbury Street, Gillingham ME7 5UH`,
    items: [
      { catalogueItemId: item.id, name: item.name, quantity: 1, estimatedPricePence: pricePence },
    ],
  });
  const delivered = (await harness.repository.orders.update(made.id, { deliveredAt: at })) as Order;
  await creditAmbassadorShares(harness.app.ctx, delivered);
  return delivered;
}

/** A £20 takeaway from this restaurant, at its 20% partner discount: £4 to us, 20p of it theirs. */
async function takeaway(shopId: string, at: Date, patch: Partial<Order> = {}): Promise<Order> {
  people += 1;
  const buyer = await harness.repository.shoppers.create({
    displayName: 'Buyer',
    phone: `+4477009${String(70_000 + people).slice(-5)}`,
    handle: `buyer-${people}`,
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
  const delivered = (await harness.repository.orders.update(made.id, {
    deliveredAt: at,
    ...patch,
  })) as Order;
  await creditAmbassadorShares(harness.app.ctx, delivered);
  return delivered;
}

const november = (day: number, hour = 12) => new Date(Date.UTC(2026, 10, day, hour));

/** Enough orders from this shop in November to take the month over the bar. */
async function overTheBar(shopId: string): Promise<void> {
  const needed = Math.ceil(harness.config.ambassador.monthlyPrizeBarPence / NET_PER_ORDER);
  for (let n = 0; n < needed; n += 1) await order(shopId, november(3 + (n % 20), 9 + (n % 8)));
}

describe('1. the month decision', () => {
  it('gives the prize to the most confirmed, ordering businesses, not counting last month or a business with no order', async () => {
    await build();
    const ada = await ambassador('Ada Obi');
    const bola = await ambassador('Bola Adeyemi');
    // Ada: three businesses confirmed in November, each with an order; a fourth confirmed in
    // October with orders in November, which does not count; a fifth confirmed with no order.
    const first = await confirmedShop(ada, november(3));
    await overTheBar(first.id);
    for (const day of [9, 20])
      await order((await confirmedShop(ada, november(day))).id, november(day + 1));
    await order((await confirmedShop(ada, new Date('2026-10-20T10:00:00.000Z'))).id, november(5));
    await confirmedShop(ada, november(25));
    // Bola: two.
    for (const day of [1, 2])
      await order((await confirmedShop(bola, november(day))).id, november(day + 2));

    const takings = await monthTakings(harness.app.ctx, '2026-11');
    expect(takings.standings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ambassadorId: ada.id, confirmedAt: expect.any(Array) }),
        expect.objectContaining({ ambassadorId: bola.id }),
      ]),
    );
    expect(takings.standings.find((row) => row.ambassadorId === ada.id)?.confirmedAt).toHaveLength(
      3,
    );
    expect(takings.standings.find((row) => row.ambassadorId === bola.id)?.confirmedAt).toHaveLength(
      2,
    );
    expect(takings.netPence).toBeGreaterThanOrEqual(harness.config.ambassador.monthlyPrizeBarPence);

    harness.setNow(DECEMBER);
    const decided = await decideMonth(harness.app.ctx, '2026-11');
    expect(decided).toEqual(
      expect.objectContaining({
        month: '2026-11',
        winnerKind: 'shopper',
        winnerId: ada.id,
        qualifyingBusinesses: 3,
        barMet: true,
        decidedAt: DECEMBER,
      }),
    );
  });

  it('breaks a tie by who got there first, and needs at least two businesses', async () => {
    await build();
    const ada = await ambassador('Ada Obi');
    const bola = await ambassador('Bola Adeyemi');
    const chidi = await ambassador('Chidi Eze');
    // Ada's second business confirmed on the 20th, Bola's on the 9th: Bola reached two first.
    const adaFirst = await confirmedShop(ada, november(1));
    await overTheBar(adaFirst.id);
    await order((await confirmedShop(ada, november(20))).id, november(21));
    for (const day of [2, 9])
      await order((await confirmedShop(bola, november(day))).id, november(day + 1));
    // Chidi: one business only, with many orders: never enough.
    const chidiShop = await confirmedShop(chidi, november(1));
    for (let n = 0; n < 5; n += 1) await order(chidiShop.id, november(2 + n));

    harness.setNow(DECEMBER);
    const decided = await decideMonth(harness.app.ctx, '2026-11');
    expect(decided?.winnerId).toBe(bola.id);
    expect(decided?.qualifyingBusinesses).toBe(2);
    expect(decided?.barMet).toBe(true);
  });

  it('records nobody when no Ambassador has two businesses, even over the bar, and pays nothing', async () => {
    await build();
    const ada = await ambassador('Ada Obi');
    await overTheBar((await confirmedShop(ada, november(1))).id);
    harness.setNow(DECEMBER);
    const decided = await decideMonth(harness.app.ctx, '2026-11');
    expect(decided).toEqual(
      expect.objectContaining({ winnerId: null, qualifyingBusinesses: 0, barMet: true }),
    );
    expect(await harness.repository.ambassadors.findByReference('prize:2026-11')).toBeNull();
    expect((await prizePanel(harness.app.ctx, 'shopper', ada.id)).lastMonthWords).toBe(
      'No prize last month, as nobody brought in enough businesses.',
    );
  });

  it('decides nothing for a month before the prize began, or after it ends', async () => {
    await build();
    expect(await decideMonth(harness.app.ctx, '2026-10')).toBeNull();
    expect(await decideMonth(harness.app.ctx, '2027-12')).toBeNull();
  });
});

describe('2. the bar: never paid before Ozi has been paid', () => {
  it('keeps the decision but pays no prize when the month is below the bar, and says so plainly', async () => {
    await build();
    const ada = await ambassador('Ada Obi');
    const bola = await ambassador('Bola Adeyemi');
    for (const day of [3, 9])
      await order((await confirmedShop(ada, november(day))).id, november(day + 1));
    const takings = await monthTakings(harness.app.ctx, '2026-11');
    expect(takings.netPence).toBe(2 * NET_PER_ORDER);
    expect(takings.netPence).toBeLessThan(harness.config.ambassador.monthlyPrizeBarPence);

    harness.setNow(DECEMBER);
    const decided = await decideMonth(harness.app.ctx, '2026-11');
    expect(decided).toEqual(
      expect.objectContaining({
        winnerId: ada.id,
        qualifyingBusinesses: 2,
        barMet: false,
        netPence: 2 * NET_PER_ORDER,
      }),
    );
    expect(await harness.repository.ambassadors.findByReference('prize:2026-11')).toBeNull();
    const summary = await ambassadorSummary(harness.app.ctx, 'shopper', ada.id);
    expect(summary.pendingPence).toBe(2 * 6);
    // Both dashboards say why, and never a figure.
    for (const who of [ada, bola]) {
      const panel = await prizePanel(harness.app.ctx, 'shopper', who.id);
      expect(panel.lastMonthWords).toBe('No prize last month, as not enough orders came in.');
      expect(JSON.stringify(panel)).not.toMatch(/\d+\.\d\d|£1[0-9][0-9]/);
    }
  });

  it('works the net from the order as it finally stands: a refunded order counts for nothing', async () => {
    await build();
    const ada = await ambassador('Ada Obi');
    const shop = await confirmedShop(ada, november(3));
    const kept = await order(shop.id, november(4));
    const refunded = await order(shop.id, november(5));
    await harness.repository.orders.update(refunded.id, { status: 'refunded' });
    const takings = await monthTakings(harness.app.ctx, '2026-11');
    // Ozi's share of the fee, the item charges, less the processor and the share, on one order.
    expect(takings.netPence).toBe(NET_PER_ORDER);
    expect(kept.status).toBe('delivered');
    // A part refund comes off the net.
    await harness.repository.orders.update(kept.id, { goodwillRefundedPence: 300 });
    expect((await monthTakings(harness.app.ctx, '2026-11')).netPence).toBe(NET_PER_ORDER - 300);
  });
});

describe('3. the sweep, and the hold', () => {
  it('decides each month once on the hourly timer, credits the prize under the 30-day hold, and does nothing again', async () => {
    await build();
    const ada = await ambassador('Ada Obi');
    const first = await confirmedShop(ada, november(3));
    await overTheBar(first.id);
    await order((await confirmedShop(ada, november(9))).id, november(10));
    // A restaurant with five orders, whose £5 is due.
    const cafe = await confirmedShop(ada, november(2), 'food');
    for (let n = 0; n < 5; n += 1) await takeaway(cafe.id, november(3 + n));

    // Still November: nothing to decide.
    expect(await sweepAmbassadorPrizes(harness.app.ctx)).toEqual({ decided: 0, bonuses: 1 });
    expect(await harness.repository.ambassadorPrizes.list()).toEqual([]);

    harness.setNow(DECEMBER);
    expect((await sweepAmbassadorPrizes(harness.app.ctx)).decided).toBe(1);
    const prize = await harness.repository.ambassadors.findByReference('prize:2026-11');
    expect(prize).toEqual(
      expect.objectContaining({
        kind: 'prize',
        ambassadorId: ada.id,
        amountPence: 2500,
        at: DECEMBER,
        availableAt: new Date(DECEMBER.getTime() + 30 * DAY),
      }),
    );
    // Pending, not available, so it cannot be withdrawn yet.
    let summary = await ambassadorSummary(harness.app.ctx, 'shopper', ada.id);
    expect(summary.pendingPence).toBeGreaterThanOrEqual(2500);
    expect(summary.availablePence).toBe(0);

    // Running again, the same hour or a day later, changes nothing.
    expect(await sweepAmbassadorPrizes(harness.app.ctx)).toEqual({ decided: 0, bonuses: 0 });
    harness.setNow(new Date(DECEMBER.getTime() + DAY));
    expect(await sweepAmbassadorPrizes(harness.app.ctx)).toEqual({ decided: 0, bonuses: 0 });
    expect(await harness.repository.ambassadorPrizes.list()).toHaveLength(1);
    expect(
      (await harness.repository.ambassadors.listFor('shopper', ada.id)).filter(
        (entry) => entry.kind === 'prize',
      ),
    ).toHaveLength(1);

    // Thirty days on, it is available.
    harness.setNow(new Date(DECEMBER.getTime() + 31 * DAY));
    summary = await ambassadorSummary(harness.app.ctx, 'shopper', ada.id);
    expect(summary.availablePence).toBeGreaterThanOrEqual(2500);
  });

  it('on the 1st, every Ambassador sees the winner by first name only', async () => {
    await build();
    const ada = await ambassador('Ada Obi');
    const bola = await ambassador('Bola Adeyemi');
    const first = await confirmedShop(ada, november(3));
    await overTheBar(first.id);
    await order((await confirmedShop(ada, november(9))).id, november(10));
    harness.setNow(DECEMBER);
    await sweepAmbassadorPrizes(harness.app.ctx);
    const seen = (await get('/referrals/me', bola.authHeader)).json().ambassador.prize;
    expect(seen).toEqual({
      runs: true,
      standingWords: 'You have 0 confirmed, ordering businesses this month.',
      barWords: 'Not enough orders yet this month for the prize.',
      lastMonthWords: "Last month's Top Ambassador: Ada, who won £25.",
      firstBusinessWords:
        'For each restaurant you bring in, you earn £5 once it has 5 paid orders, and £15 more once it has 20.',
      levelWords:
        "You have brought in 0 businesses. You earn 5% on restaurants, for 6 months from each one's approval. At 10, it goes up to 7% for 12 months.",
    });
    expect(JSON.stringify(seen)).not.toContain('Obi');
  });
});

describe('4. the restaurant bonuses (ruling 107)', () => {
  const bonuses = async (id: string) =>
    (await harness.repository.ambassadors.listFor('shopper', id)).filter(
      (entry) => entry.kind === 'restaurant-bonus',
    );

  it('are £5 at the 5th paid order and £15 more at the 20th, each once, held from that delivery', async () => {
    await build();
    const ada = await ambassador('Ada Obi');
    const cafe = await confirmedShop(ada, november(1), 'food');
    for (let n = 0; n < 4; n += 1) await takeaway(cafe.id, november(2 + n));
    const words = async () =>
      (await get('/referrals/me', ada.authHeader)).json().ambassador.prize.firstBusinessWords;
    expect(await words()).toBe(`${cafe.name} has 4 of 5 paid orders. At 5, you earn £5.`);
    expect(await bonuses(ada.id)).toEqual([]);

    await takeaway(cafe.id, november(6));
    // Five shares of 20p, and the £5.
    expect((await ambassadorSummary(harness.app.ctx, 'shopper', ada.id)).pendingPence).toBe(600);
    expect(await bonuses(ada.id)).toEqual([
      expect.objectContaining({
        partnerShopId: cafe.id,
        amountPence: 500,
        at: november(6),
        availableAt: new Date(november(6).getTime() + 30 * DAY),
        reference: `restaurant-bonus:${cafe.id}:5`,
      }),
    ]);
    expect(await words()).toBe(`${cafe.name} has 5 of 20 paid orders. At 20, you earn £15.`);

    for (let n = 0; n < 16; n += 1) await takeaway(cafe.id, november(7 + n));
    await ambassadorSummary(harness.app.ctx, 'shopper', ada.id);
    await sweepAmbassadorPrizes(harness.app.ctx);
    expect((await bonuses(ada.id)).map((entry) => entry.amountPence).sort()).toEqual([1500, 500]);
    expect(await words()).toBe(`${cafe.name} has earned you every bonus.`);
  });

  it('are for every restaurant, and never for a shop or another branch', async () => {
    await build();
    const ada = await ambassador('Ada Obi');
    const one = await confirmedShop(ada, november(1), 'food');
    const two = await confirmedShop(ada, november(1), 'food');
    const shop = await confirmedShop(ada, november(1));
    const branch = await confirmedShop(ada, november(1), 'food');
    await harness.repository.partnerShops.update(branch.id, { branchOfShopId: one.id });
    for (let n = 0; n < 5; n += 1) {
      for (const cafe of [one, two, branch]) await takeaway(cafe.id, november(2 + n));
      await order(shop.id, november(2 + n));
    }
    await sweepAmbassadorPrizes(harness.app.ctx);
    expect((await bonuses(ada.id)).map((entry) => entry.partnerShopId).sort()).toEqual(
      [one.id, two.id].sort(),
    );
  });

  it('wait for the next order when a refund takes the count back below 5', async () => {
    await build();
    const ada = await ambassador('Ada Obi');
    const cafe = await confirmedShop(ada, november(1), 'food');
    const orders = [];
    for (let n = 0; n < 4; n += 1) orders.push(await takeaway(cafe.id, november(2 + n)));
    await harness.repository.orders.update(orders[1]!.id, { status: 'refunded' });
    await takeaway(cafe.id, november(6));
    await ambassadorSummary(harness.app.ctx, 'shopper', ada.id);
    const [row] = await restaurantProgress(harness.app.ctx, 'shopper', ada.id);
    expect(row?.deliveredAt).toHaveLength(4);
    expect(await bonuses(ada.id)).toEqual([]);

    await takeaway(cafe.id, november(8));
    await ambassadorSummary(harness.app.ctx, 'shopper', ada.id);
    expect(await bonuses(ada.id)).toEqual([
      expect.objectContaining({ amountPence: 500, at: november(8) }),
    ]);
  });

  it('give nothing to somebody removed, nor the first one twice after the old £10 bonus', async () => {
    await build();
    const ada = await ambassador('Ada Obi');
    const bola = await ambassador('Bola Adeyemi');
    const hers = await confirmedShop(ada, november(1), 'food');
    const his = await confirmedShop(bola, november(1), 'food');
    const agreement = (await harness.repository.ambassadors.findAgreement('shopper', bola.id))!;
    await harness.repository.ambassadors.updateAgreement(agreement.id, { status: 'removed' });
    // Ada's restaurant already earned her the first-business bonus of ruling 91.
    await harness.repository.ambassadors.add({
      ambassadorKind: 'shopper',
      ambassadorId: ada.id,
      kind: 'first-business-bonus',
      partnerShopId: hers.id,
      orderId: null,
      profitPence: 0,
      amountPence: 1000,
      reference: `first-business-bonus:shopper:${ada.id}`,
      recordedBy: null,
      at: november(1),
    });
    for (let n = 0; n < 20; n += 1) await takeaway(hers.id, november(2 + n));
    for (let n = 0; n < 5; n += 1) await takeaway(his.id, november(2 + n));
    await sweepAmbassadorPrizes(harness.app.ctx);
    expect((await bonuses(ada.id)).map((entry) => entry.amountPence)).toEqual([1500]);
    expect(await bonuses(bola.id)).toEqual([]);
  });
});

describe('5. the dashboard words this month', () => {
  it('say the live standing and whether the bar is met yet, with nobody else’s numbers', async () => {
    await build();
    const ada = await ambassador('Ada Obi');
    const bola = await ambassador('Bola Adeyemi');
    const shop = await confirmedShop(ada, november(1), 'food');
    await takeaway(shop.id, november(2));
    let panel = (await get('/referrals/me', ada.authHeader)).json().ambassador.prize;
    expect(panel).toEqual({
      runs: true,
      standingWords: 'You have 1 confirmed, ordering business this month.',
      barWords: 'Not enough orders yet this month for the prize.',
      lastMonthWords: 'The Top Ambassador prize began in November 2026.',
      firstBusinessWords: `${shop.name} has 1 of 5 paid orders. At 5, you earn £5.`,
      levelWords:
        "You have brought in 1 business. You earn 5% on restaurants, for 6 months from each one's approval. At 10, it goes up to 7% for 12 months.",
    });
    await overTheBar((await confirmedShop(ada, november(1))).id);
    panel = (await get('/referrals/me', bola.authHeader)).json().ambassador.prize;
    expect(panel.standingWords).toBe('You have 0 confirmed, ordering businesses this month.');
    expect(panel.barWords).toBe('The £25 prize is on this month.');
    // Bola's dashboard carries no count of Ada's and no company figure.
    expect(JSON.stringify(panel)).not.toMatch(/£1\d\d|\b1 confirmed/);
  });

  it('says the prize runs from November 2026 in a month before it, and nothing before they apply', async () => {
    await build(new Date('2026-10-15T10:00:00.000Z'));
    const ada = await ambassador('Ada Obi');
    const panel = (await get('/referrals/me', ada.authHeader)).json().ambassador.prize;
    expect(panel.runs).toBe(false);
    expect(panel.standingWords).toBe(
      'The Top Ambassador prize runs from November 2026 to November 2027.',
    );
    const nobody = await signUpShopper(harness, { displayName: 'Nobody', phone: '+447700900999' });
    expect((await get('/referrals/me', nobody.authHeader)).json().ambassador.prize).toBeNull();
  });
});

describe('6. the terms version bump', () => {
  it('asks an Ambassador on the 31 October terms to agree again before withdrawing, and refuses the old version', async () => {
    await build();
    expect(AMBASSADOR_TERMS_VERSION).toBe('2027-01-01');
    const ada = await ambassador('Ada Obi', '2026-10-31a');
    const me = (await get('/referrals/me', ada.authHeader)).json().ambassador;
    expect(me.termsChanged).toBe(true);
    expect(me.termsChangedWords).toBe(TERMS_CHANGED_WORDS);
    expect(me.termsVersion).toBe('2027-01-01');
    expect(me.canWithdraw).toBe(false);
    const withdraw = await post('/ambassador/withdraw', {}, ada.authHeader);
    expect(withdraw.statusCode).toBe(409);
    expect(withdraw.json().error.message).toBe(TERMS_CHANGED_WORDS);
    // An old page cannot agree to the old version by accident.
    const stale = await post(
      '/ambassador/join',
      { termsAgreed: true, termsVersion: '2026-10-31a' },
      ada.authHeader,
    );
    expect(stale.statusCode).toBe(400);
    // Agreeing to the new version clears it.
    const agreed = await post(
      '/ambassador/join',
      { termsAgreed: true, termsVersion: AMBASSADOR_TERMS_VERSION },
      ada.authHeader,
    );
    expect(agreed.statusCode, agreed.body).toBe(200);
    expect((await get('/referrals/me', ada.authHeader)).json().ambassador.termsChanged).toBe(false);
  });
});

describe('7. the owner', () => {
  async function ownerSignedIn(): Promise<Record<string, string>> {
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

  it('sees every decision and bonus; the staff key does not', async () => {
    await build();
    const ada = await ambassador('Ada Obi');
    const first = await confirmedShop(ada, november(3));
    await overTheBar(first.id);
    const cafe = await confirmedShop(ada, november(9), 'food');
    for (let n = 0; n < 5; n += 1) await takeaway(cafe.id, november(10 + n));
    harness.setNow(DECEMBER);
    await sweepAmbassadorPrizes(harness.app.ctx);

    expect((await get('/staff/ambassadors/prizes', STAFF)).statusCode).toBe(403);
    const owner = await ownerSignedIn();
    const seen = await get('/staff/ambassadors/prizes', owner);
    expect(seen.statusCode, seen.body).toBe(200);
    expect(seen.json()).toEqual(
      expect.objectContaining({
        prizePence: 2500,
        barPence: 12500,
        prizes: [
          expect.objectContaining({
            month: '2026-11',
            monthWords: 'November 2026',
            winnerName: 'Ada Obi',
            qualifyingBusinesses: 2,
            barMet: true,
            prizePence: 2500,
          }),
        ],
        firstBusinessBonuses: [
          expect.objectContaining({
            ambassadorName: 'Ada Obi',
            business: cafe.name,
            amountPence: 500,
          }),
        ],
      }),
    );
    expect(seen.json().prizes[0].netPence).toBeGreaterThanOrEqual(12500);
  });

  it("answers Ozi's ambassador_prizes tool with the winner by name and the outcome", async () => {
    await build();
    const ada = await ambassador('Ada Obi');
    const first = await confirmedShop(ada, november(3));
    await overTheBar(first.id);
    const cafe = await confirmedShop(ada, november(9), 'food');
    for (let n = 0; n < 5; n += 1) await takeaway(cafe.id, november(10 + n));
    harness.setNow(DECEMBER);
    await sweepAmbassadorPrizes(harness.app.ctx);
    const answer = await ambassadorPrizesForVoice(harness.app.ctx);
    expect(answer.lastMonth).toBe('November 2026');
    expect(answer.prizes).toEqual([
      expect.objectContaining({
        month: 'November 2026',
        winner: 'Ada Obi',
        qualifyingBusinesses: 2,
        barMet: true,
        prizePaid: '£25',
        outcome: 'Ada Obi won £25.',
      }),
    ]);
    expect(answer.firstBusinessBonuses).toEqual([
      expect.objectContaining({ ambassador: 'Ada Obi', amount: '£5.00' }),
    ]);
    expect(answer.rules).toContain('at least £125');
    expect(answer.rules).toContain('£5 once it has 5 paid orders, and £15 more once it has 20');
  });
});
