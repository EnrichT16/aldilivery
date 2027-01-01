/** Customer referral earnings (Anthony, 1 January 2027, ruling 108): the sums, words and checks. */
import { describe, expect, it } from 'vitest';

import {
  accountNumberDigits,
  parseStoreConfig,
  referralLevelFor,
  referralLevelWords,
  referralNoticeWords,
  referralPayWords,
  referralShareWords,
  sortCodeDigits,
  withinReferralMonths,
} from '../src/index.js';
import { loadStoreConfig, storeConfigPath } from '../src/node.js';
import { readFileSync } from 'node:fs';

const settings = loadStoreConfig().referrals.earnings;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const raw = (): any => JSON.parse(readFileSync(storeConfigPath(), 'utf8'));

describe('referral earnings', () => {
  it('is switched off as configured', () => {
    expect(settings.enabled).toBe(false);
  });

  it('pays 10p for 6 months, then 15p for 12 once 10 friends have ordered', () => {
    expect(referralLevelFor(0, settings)).toMatchObject({ pencePerOrder: 10, months: 6 });
    expect(referralLevelFor(9, settings)).toMatchObject({ pencePerOrder: 10, months: 6 });
    expect(referralLevelFor(10, settings)).toMatchObject({ pencePerOrder: 15, months: 12 });
    const joined = new Date('2027-01-10T10:00:00Z');
    const first = referralLevelFor(1, settings);
    expect(withinReferralMonths(joined, new Date('2027-07-09T10:00:00Z'), first)).toBe(true);
    expect(withinReferralMonths(joined, new Date('2027-07-11T10:00:00Z'), first)).toBe(false);
  });

  it('says it in plain words', () => {
    expect(referralPayWords(settings)).toBe(
      'We pay once a month, when you have earned £10 or more. A bank transfer fee of up to 20p may be taken from your payment. We always show you the fee first.',
    );
    expect(referralLevelWords(3, settings)).toContain('3 of 10 friends have had an order.');
    expect(referralLevelWords(12, settings)).toContain('That is the highest level.');
    expect(referralShareWords('Shop', 'https://x')).toMatch(/^Ad: /);
    expect(referralNoticeWords('Shop')).toContain('They see your first name');
  });

  it('reads a sort code and account number however they are typed', () => {
    expect(sortCodeDigits('12-34-56')).toBe('123456');
    expect(sortCodeDigits('12 34 5')).toBeNull();
    expect(accountNumberDigits('1234 5678')).toBe('12345678');
    expect(accountNumberDigits('1234567')).toBe('01234567');
    expect(accountNumberDigits('12345')).toBeNull();
  });

  it('refuses settings that make no sense, and is off when they are missing', () => {
    const missing = raw();
    delete missing.referrals.earnings;
    expect(parseStoreConfig(missing).referrals.earnings.enabled).toBe(false);
    const falls = raw();
    falls.referrals.earnings.levels[1].pencePerOrder = 5;
    expect(() => parseStoreConfig(falls)).toThrow(/must rise/);
    const fee = raw();
    fee.referrals.earnings.bankFeeMaximumPence = 1000;
    expect(() => parseStoreConfig(fee)).toThrow(/less than the smallest payment/);
    const word = raw();
    word.referrals.earnings.enabled = 'yes';
    expect(() => parseStoreConfig(word)).toThrow(/true or false/);
  });
});
