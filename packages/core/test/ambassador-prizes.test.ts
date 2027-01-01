/**
 * Top Ambassador of the month (Anthony, 2 November 2026, ruling 91) and the restaurant bonuses
 * (1 January 2027, ruling 107): the pure sums and the words, and the figures in config/store.json.
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  decideMonthlyPrize,
  lastMonthPrizeWords,
  monthAfter,
  monthBefore,
  monthWords,
  oziNetOnOrderPence,
  prizeBarMet,
  prizeBarWords,
  prizeMonthRuns,
  prizeStandingWords,
  prizeTermsWords,
  restaurantBonusesDue,
  restaurantBonusesWords,
  restaurantBonusProgressWords,
  ukMonthKey,
} from '../src/ambassador-prizes.js';
import { parseStoreConfig } from '../src/config.js';
import { loadStoreConfig, storeConfigPath } from '../src/node.js';
import { AMBASSADOR_TERMS_VERSION } from '../src/referrals.js';

const settings = loadStoreConfig().ambassador;

describe('the months', () => {
  it('counts a month in UK time: 11pm on 31 October UTC is November in summer time, October in winter', () => {
    // British Summer Time ended on 25 October 2026, so 31 October 23:30Z is still October.
    expect(ukMonthKey(new Date('2026-10-31T23:30:00.000Z'))).toBe('2026-10');
    // On 30 June 23:30Z, UK time is 00:30 on 1 July.
    expect(ukMonthKey(new Date('2027-06-30T23:30:00.000Z'))).toBe('2027-07');
    expect(ukMonthKey(new Date('2026-11-02T10:00:00.000Z'))).toBe('2026-11');
  });

  it('moves a month back and forward, across the year end', () => {
    expect(monthBefore('2026-11')).toBe('2026-10');
    expect(monthBefore('2027-01')).toBe('2026-12');
    expect(monthAfter('2026-12')).toBe('2027-01');
    expect(monthAfter('2026-11')).toBe('2026-12');
    expect(monthWords('2026-11')).toBe('November 2026');
  });

  it('runs from November 2026 to November 2027, both counted, as the figures say', () => {
    expect(prizeMonthRuns('2026-10', settings)).toBe(false);
    expect(prizeMonthRuns('2026-11', settings)).toBe(true);
    expect(prizeMonthRuns('2027-11', settings)).toBe(true);
    expect(prizeMonthRuns('2027-12', settings)).toBe(false);
  });

  it('refuses a bar below the prize, a month not written YYYY-MM, or an end before the start', () => {
    const file = JSON.parse(readFileSync(storeConfigPath(), 'utf8')) as Record<string, unknown>;
    const ambassador = file['ambassador'] as Record<string, unknown>;
    expect(() =>
      parseStoreConfig({
        ...file,
        ambassador: { ...ambassador, monthlyPrizeBarPence: 2000, monthlyPrizePence: 2500 },
      }),
    ).toThrow(/monthlyPrizeBarPence must be at least/);
    expect(() =>
      parseStoreConfig({ ...file, ambassador: { ...ambassador, monthlyPrizeFromMonth: 'Nov 26' } }),
    ).toThrow(/YYYY-MM/);
    expect(() =>
      parseStoreConfig({
        ...file,
        ambassador: { ...ambassador, monthlyPrizeUntilMonth: '2026-10' },
      }),
    ).toThrow(/monthlyPrizeUntilMonth/);
  });
});

describe('the month decision', () => {
  const at = (day: number, hour = 10) => new Date(Date.UTC(2026, 10, day, hour));

  it('goes to the most confirmed, ordering businesses, at least two', () => {
    const decision = decideMonthlyPrize(
      [
        { ambassadorKind: 'shopper', ambassadorId: 'ada', confirmedAt: [at(3), at(9), at(20)] },
        { ambassadorKind: 'runner', ambassadorId: 'bola', confirmedAt: [at(1), at(2)] },
        { ambassadorKind: 'shopper', ambassadorId: 'chidi', confirmedAt: [at(1)] },
      ],
      settings,
    );
    expect(decision.winner?.ambassadorId).toBe('ada');
    expect(decision.qualifyingBusinesses).toBe(3);
  });

  it('gives nobody the prize with one business each, or none', () => {
    expect(
      decideMonthlyPrize(
        [{ ambassadorKind: 'shopper', ambassadorId: 'chidi', confirmedAt: [at(1)] }],
        settings,
      ),
    ).toEqual({ winner: null, qualifyingBusinesses: 0 });
    expect(decideMonthlyPrize([], settings)).toEqual({ winner: null, qualifyingBusinesses: 0 });
  });

  it('breaks a tie by who got there first: the earlier confirmation of the last counted business', () => {
    const decision = decideMonthlyPrize(
      [
        // Ada's second business confirmed on the 20th; Bola's on the 9th. Bola got there first,
        // even though Ada's first business came before Bola's.
        { ambassadorKind: 'shopper', ambassadorId: 'ada', confirmedAt: [at(1), at(20)] },
        { ambassadorKind: 'runner', ambassadorId: 'bola', confirmedAt: [at(9), at(2)] },
      ],
      settings,
    );
    expect(decision.winner?.ambassadorId).toBe('bola');
    expect(decision.qualifyingBusinesses).toBe(2);
  });

  it('pays only when the month reaches the bar, £125', () => {
    expect(prizeBarMet(12499, settings)).toBe(false);
    expect(prizeBarMet(12500, settings)).toBe(true);
  });
});

describe('net income from Ambassador-brought businesses', () => {
  it('is the fee less the Runner, the extra, the item charges, the mark-up and the discount, less the processor, the shares and refunds', () => {
    expect(
      oziNetOnOrderPence({
        feePence: 1099,
        runnerPaymentPence: 500,
        allowanceExtraPence: 599,
        itemChargesPence: 150,
        markupPence: 300,
        discountPence: 200,
        processorCostPence: 56,
        ambassadorSharesPence: 7,
        refundedPence: 100,
      }),
    ).toBe(1099 - 500 + 599 + 150 + 300 + 200 - 56 - 7 - 100);
  });

  it('is never below nothing, and counts a fee below the Runner against the discount (ruling 107)', () => {
    expect(
      oziNetOnOrderPence({
        feePence: 399,
        runnerPaymentPence: 500,
        allowanceExtraPence: 0,
        itemChargesPence: 50,
        markupPence: 0,
        discountPence: 0,
        processorCostPence: 80,
        ambassadorSharesPence: 1,
        refundedPence: 0,
      }),
    ).toBe(0);
    // A £20 partner takeaway at 20%: £3.99 fee, £5 to the Runner, £4 discount, 56p of card costs
    // and 20p to the Ambassador: £2.23 is left, as the founder was told.
    expect(
      oziNetOnOrderPence({
        feePence: 399,
        runnerPaymentPence: 500,
        allowanceExtraPence: 0,
        itemChargesPence: 0,
        markupPence: 0,
        discountPence: 400,
        processorCostPence: 56,
        ambassadorSharesPence: 20,
        refundedPence: 0,
      }),
    ).toBe(223);
  });
});

describe('the restaurant bonuses (ruling 107)', () => {
  it('are £5 at the 5th paid order and £15 more at the 20th', () => {
    const due = (orders: number) => restaurantBonusesDue(orders, settings).map((one) => one.pence);
    expect(due(4)).toEqual([]);
    expect(due(5)).toEqual([500]);
    expect(due(19)).toEqual([500]);
    expect(due(20)).toEqual([500, 1500]);
    expect(due(200)).toEqual([500, 1500]);
  });
});

describe('the words', () => {
  it('say the standing, met or not met, and never a figure beyond that', () => {
    expect(prizeStandingWords(1)).toBe('You have 1 confirmed, ordering business this month.');
    expect(prizeStandingWords(0)).toBe('You have 0 confirmed, ordering businesses this month.');
    expect(prizeBarWords(true, settings)).toBe('The £25 prize is on this month.');
    expect(prizeBarWords(false, settings)).toBe('Not enough orders yet this month for the prize.');
  });

  it("say last month's winner by first name, or why there was no prize", () => {
    expect(lastMonthPrizeWords({ winnerFirstName: 'Ada', barMet: true }, settings)).toBe(
      "Last month's Top Ambassador: Ada, who won £25.",
    );
    expect(lastMonthPrizeWords({ winnerFirstName: 'Ada', barMet: false }, settings)).toBe(
      'No prize last month, as not enough orders came in.',
    );
    expect(lastMonthPrizeWords({ winnerFirstName: null, barMet: true }, settings)).toBe(
      'No prize last month, as nobody brought in enough businesses.',
    );
    expect(lastMonthPrizeWords(null, settings)).toBe("Last month's prize is being decided.");
  });

  it('say how far each restaurant has got (ruling 107)', () => {
    expect(restaurantBonusesWords(settings)).toBe(
      '£5 once it has 5 paid orders, and £15 more once it has 20',
    );
    expect(restaurantBonusProgressWords([], settings)).toBe(
      'For each restaurant you bring in, you earn £5 once it has 5 paid orders, and £15 more once it has 20.',
    );
    expect(
      restaurantBonusProgressWords(
        [
          { name: 'Ada’s Kitchen', paidOrders: 3 },
          { name: 'Bola’s Grill', paidOrders: 5 },
          { name: 'Cafe Chi', paidOrders: 20 },
        ],
        settings,
      ),
    ).toBe(
      'Ada’s Kitchen has 3 of 5 paid orders. At 5, you earn £5. Bola’s Grill has 5 of 20 paid orders. At 20, you earn £15. Cafe Chi has earned you every bonus.',
    );
  });

  it('give the terms the prize, the bar as pounds, the two-business minimum and the dates', () => {
    const words = prizeTermsWords(settings);
    expect(words.prize).toContain('From November 2026 to November 2027');
    expect(words.prize).toContain('wins £25, with at least 2 such businesses');
    expect(words.prize).toContain('is at least £125');
    expect(words.prize).toContain('A month below that pays no prize.');
    expect(words.bonus).toContain('For each restaurant, café or takeaway you introduced');
    expect(words.bonus).toContain('£5 once it has 5 paid orders, and £15 more once it has 20');
    expect(words.bonus).toContain('refunded do not count');
  });

  it('bumps the terms version, so every Ambassador agrees again', () => {
    expect(AMBASSADOR_TERMS_VERSION).toBe('2027-01-01');
  });
});
