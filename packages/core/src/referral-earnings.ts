/**
 * Customer referral earnings (Anthony, 1 January 2027, ruling 108): what everybody with a referral
 * link earns when somebody they brought orders. The sums and the words, in one place, for the
 * server and the web app alike; every figure comes from `referrals.earnings` in config/store.json
 * (Rule Nine), which also switches the whole thing on.
 *
 * So much on each completed order of each friend, for so many months from the day the friend
 * joined; more, for longer, once enough friends have had an order. It is separate from the
 * Ambassadors, who earn from businesses, but the hold, the refunds and the months are worked out
 * by the same sums (referrals.ts).
 */

import { withinAmbassadorMonths } from './referrals.js';

/** What somebody earns on each order, from so many friends who have had one delivered. */
export interface ReferralEarningLevel {
  /** From this many friends with a delivered order. The first is 0. */
  readonly fromFriends: number;
  readonly pencePerOrder: number;
  /** For this many months from the day each friend joined. */
  readonly months: number;
}

export interface ReferralEarningSettings {
  /** Off: nothing is earned, shown or said, and the voucher levels are as they were. */
  readonly enabled: boolean;
  /** Smallest first. */
  readonly levels: readonly ReferralEarningLevel[];
  /** Days after delivery an earning waits, pending, for refunds and complaints. */
  readonly holdDays: number;
  /** Paid once a month, once at least this much is available. Less carries over. */
  readonly payoutMinimumPence: number;
  /** The most the bank transfer fee can take off one payment. */
  readonly bankFeeMaximumPence: number;
}

/** The version of the referral earnings terms, kept with the yes given when a payment is set up. */
export const REFERRAL_TERMS_VERSION = '2027-01-01';

/** "10p", "£1", "£1.50": a small sum as people say it. */
export function smallMoneyWords(pence: number, symbol = '£'): string {
  if (pence < 100) return `${pence}p`;
  return pence % 100 === 0
    ? `${symbol}${Math.floor(pence / 100)}`
    : `${symbol}${Math.floor(pence / 100)}.${String(pence % 100).padStart(2, '0')}`;
}

/** The level somebody with this many ordering friends is on: the highest they have reached. */
export function referralLevelFor(
  friends: number,
  settings: Pick<ReferralEarningSettings, 'levels'>,
): ReferralEarningLevel {
  const reached = settings.levels.filter((level) => friends >= level.fromFriends).at(-1);
  if (!reached) throw new TypeError('There are no referral earning levels.');
  return reached;
}

/** Whether an order at this moment still earns, for a friend who joined then. */
export function withinReferralMonths(
  joinedAt: Date,
  at: Date,
  level: Pick<ReferralEarningLevel, 'months'>,
): boolean {
  return withinAmbassadorMonths(joinedAt, at, level);
}

/** "You earn 10p an order, for 6 months from the day each friend joined. 3 of 10 friends…" */
export function referralLevelWords(
  friends: number,
  settings: Pick<ReferralEarningSettings, 'levels'>,
  symbol = '£',
): string {
  const now = referralLevelFor(friends, settings);
  const next = settings.levels.find((level) => level.fromFriends > friends);
  const earn = `You earn ${smallMoneyWords(now.pencePerOrder, symbol)} on each order a friend has delivered, for ${now.months} months from the day they joined.`;
  return next
    ? `${earn} ${friends} of ${next.fromFriends} friends have had an order. At ${next.fromFriends}, it goes up to ${smallMoneyWords(next.pencePerOrder, symbol)} an order, for ${next.months} months.`
    : `${earn} That is the highest level.`;
}

/** The levels in one plain phrase, for the terms and for the assistant. */
export function referralLevelsWords(
  settings: Pick<ReferralEarningSettings, 'levels'>,
  symbol = '£',
): string {
  return settings.levels
    .map((level, index) =>
      index === 0
        ? `${smallMoneyWords(level.pencePerOrder, symbol)} on each order a friend has delivered, for ${level.months} months from the day they joined`
        : `${smallMoneyWords(level.pencePerOrder, symbol)} an order for ${level.months} months once ${level.fromFriends} friends have had an order delivered`,
    )
    .join(', then ');
}

/** How and when it is paid, in Anthony's own words, with the figures from the settings. */
export function referralPayWords(
  settings: Pick<ReferralEarningSettings, 'payoutMinimumPence' | 'bankFeeMaximumPence'>,
  symbol = '£',
): string {
  return `We pay once a month, when you have earned ${smallMoneyWords(settings.payoutMinimumPence, symbol)} or more. A bank transfer fee of up to ${smallMoneyWords(settings.bankFeeMaximumPence, symbol)} may be taken from your payment. We always show you the fee first.`;
}

/** Told to everybody signing up, before they do: what the person who invited them will see. */
export function referralNoticeWords(productName: string): string {
  return `If somebody invited you to ${productName}, they can earn a little each time one of your orders is delivered. It costs you nothing. They see your first name and how much they have earned from you, and never what you ordered, when, or where you live.`;
}

/**
 * The message shared with the link. It begins with "Ad:", because a link somebody earns from is
 * advertising, and the rules want that said first.
 */
export function referralShareWords(productName: string, link: string): string {
  return `Ad: I earn a little when you order. Join me on ${productName}, shopping brought to your door: ${link}`;
}

/** Everything about the scheme in a few sentences, for the assistant's facts. */
export function referralEarningsFacts(settings: ReferralEarningSettings, symbol = '£'): string {
  return `Referral earnings: everybody has a referral link, and earns ${referralLevelsWords(settings, symbol)}. Each earning waits ${settings.holdDays} days for refunds. ${referralPayWords(settings, symbol)} They choose a bank transfer or a shopping voucher, and a person approves every payment. They see each friend by first name and what that friend earned them, never what was ordered. This has replaced the vouchers for reaching so many active referrals; one already earned is kept. Ambassadors are separate and earn from businesses. Never ask for, repeat or take bank details: they are typed on the Referral earnings page only.`;
}

/** A sort code as six digits, or null. "12-34-56", "12 34 56" and "123456" are all one. */
export function sortCodeDigits(typed: string): string | null {
  const digits = typed.replace(/[\s-]/g, '');
  return /^\d{6}$/.test(digits) ? digits : null;
}

/** A UK account number as eight digits, or null. Six and seven digit ones are padded, as banks do. */
export function accountNumberDigits(typed: string): string | null {
  const digits = typed.replace(/[\s-]/g, '');
  return /^\d{6,8}$/.test(digits) ? digits.padStart(8, '0') : null;
}
