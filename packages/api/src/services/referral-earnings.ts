/**
 * Customer referral earnings (Anthony, 1 January 2027, ruling 108). Everybody with a referral link
 * earns a little on each order, once it is delivered, of each Shopper who joined through it. Every
 * figure is in `referrals.earnings` in config/store.json, which also switches it on; while it is
 * off nothing here does anything and the voucher levels are as they were.
 *
 * Kept apart from the Ambassadors, who earn from businesses, and built from the same pieces: what
 * an order finally came to and what was given back (`paidAndRefunded`), the hold, the months and
 * the part left after a refund (core/referrals.ts).
 *
 * - One earning for each whole order, however many Runners brought it. Pending for `holdDays`,
 *   smaller or nothing after a refund; a refund after that is a deduction. A card chargeback
 *   leaves it worth nothing.
 * - Only from a Shopper who was told at sign-up that whoever invited them sees their first name
 *   and earns from their orders (`earningsNoticeAt`). Earlier friends joined on our word that they
 *   would not be shown: they count towards the next level, and are never named or earned from.
 * - Never for a demo account or order, a closed account, or yourself.
 * - Once a month whoever has enough available, and has said how they want it, is put up. The
 *   founder approves, then pays each one himself by bank transfer, or sends a voucher, and marks
 *   it paid. Nothing here ever moves money.
 */

import type { FastifyBaseLogger } from 'fastify';

import {
  accountNumberDigits,
  ambassadorAvailableAt,
  ambassadorEarningAfterRefunds,
  firstNameOf,
  formatPence,
  monthWords,
  referralLevelFor,
  referralLevelWords,
  referralPayWords,
  REFERRAL_TERMS_VERSION,
  smallMoneyWords,
  sortCodeDigits,
  ukMonthKey,
  withinReferralMonths,
} from '@aldilivery/core';

import type { AppContext } from '../app.js';
import type {
  Order,
  ReferralEarning,
  ReferralKind,
  ReferralPayDetails,
  ReferralPayment,
} from '../domain.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../errors.js';
import { seal, sealingKey, unseal } from '../lib/seal.js';
import type { StaffActor } from '../lib/staff.js';
import { EARNS, paidAndRefunded } from './ambassadors.js';
import { askOwner } from './owner-desk.js';
import { findAccount, referralLink, samePerson, type ReferralContext } from './referrals.js';
import { deliverVoucher } from './vouchers.js';

type PayContext = ReferralContext & Pick<AppContext, 'env'>;

const settingsOf = (ctx: ReferralContext) => ctx.config.referrals.earnings;

/* ------------------------------------------------------------------ earning */

async function isDemo(ctx: ReferralContext, kind: ReferralKind, id: string): Promise<boolean> {
  if (kind === 'shopper') return (await ctx.repository.shoppers.findById(id))?.isDemo === true;
  if (kind === 'runner') return (await ctx.repository.runners.findById(id))?.isDemo === true;
  return false;
}

/** How many of the Shoppers somebody brought have had an order delivered. */
export async function orderingFriends(
  ctx: ReferralContext,
  kind: ReferralKind,
  id: string,
): Promise<number> {
  let friends = 0;
  for (const referral of await ctx.repository.referrals.listForReferrer(kind, id)) {
    if (referral.joinedKind !== 'shopper') continue;
    const orders = await ctx.repository.orders.listForShopper(referral.joinedId);
    if (orders.some((order) => EARNS.has(order.status) && !order.isDemo)) friends += 1;
  }
  return friends;
}

/** What is left of an earning as the whole order now stands, its parts' refunds included. */
async function worthNow(ctx: ReferralContext, order: Order, pence: number): Promise<number> {
  const { paidPence, refundedPence } = await paidAndRefunded(ctx, order);
  let refunded = refundedPence;
  if (order.splitAt) {
    for (const part of await ctx.repository.orders.listParts(order.id)) {
      if (EARNS.has(part.status)) refunded += (await paidAndRefunded(ctx, part)).refundedPence;
    }
  }
  return ambassadorEarningAfterRefunds(pence, paidPence, refunded);
}

/**
 * An order was delivered: what it earns whoever referred the Shopper. Read again from the
 * database, once for each whole order. Never throws, so it can never hold an order up.
 */
export async function creditReferralEarning(
  ctx: ReferralContext,
  delivered: Pick<Order, 'id'>,
  log?: FastifyBaseLogger,
): Promise<ReferralEarning | null> {
  const settings = settingsOf(ctx);
  if (!settings.enabled) return null;
  try {
    const { repository } = ctx;
    const found = await repository.orders.findById(delivered.id);
    const order = found?.splitParentId
      ? await repository.orders.findById(found.splitParentId)
      : found;
    if (!order || !EARNS.has(order.status) || !order.deliveredAt || order.isDemo) return null;
    const referral = await repository.referrals.findFor('shopper', order.shopperId);
    if (!referral?.earningsNoticeAt) return null;
    const { referrerKind, referrerId } = referral;
    const referrer = await findAccount(ctx, referrerKind, referrerId);
    const friend = await findAccount(ctx, 'shopper', order.shopperId);
    if (!referrer || referrer.closed || !friend || friend.closed) return null;
    if (samePerson(referrer, friend)) return null;
    if (await isDemo(ctx, 'shopper', order.shopperId)) return null;
    if (await isDemo(ctx, referrerKind, referrerId)) return null;
    const level = referralLevelFor(await orderingFriends(ctx, referrerKind, referrerId), settings);
    if (!withinReferralMonths(referral.createdAt, order.deliveredAt, level)) return null;
    const amountPence = await worthNow(ctx, order, level.pencePerOrder);
    if (amountPence <= 0) return null;
    return await repository.referralEarnings.add({
      referrerKind,
      referrerId,
      friendId: order.shopperId,
      kind: 'earning',
      orderId: order.id,
      amountPence,
      fullPence: level.pencePerOrder,
      availableAt: ambassadorAvailableAt(order.deliveredAt, settings),
      reference: `earning:${order.id}`,
      at: order.deliveredAt,
    });
  } catch (failure) {
    log?.warn({ orderId: delivered.id, err: failure }, 'A referral earning could not be recorded');
    return null;
  }
}

/**
 * Brings what one order earned up to date with how the order now stands: a pending earning
 * follows it; one already available keeps its worth, and what was given back since is a
 * deduction, made once and only ever made larger.
 */
async function reconcile(ctx: ReferralContext, earning: ReferralEarning): Promise<void> {
  const { repository } = ctx;
  const order = await repository.orders.findById(earning.orderId);
  const worth =
    order && earning.disputedAt === null ? await worthNow(ctx, order, earning.fullPence) : 0;
  if (worth >= earning.amountPence) return;
  if (earning.availableAt && earning.availableAt.getTime() > ctx.now().getTime()) {
    await repository.referralEarnings.update(earning.id, { amountPence: worth });
    return;
  }
  const owed = earning.amountPence - worth;
  const reference = `deduction:${earning.id}`;
  const earlier = (await repository.referralEarnings.listForOrder(earning.orderId)).find(
    (row) => row.reference === reference,
  );
  if (!earlier) {
    await repository.referralEarnings.add({
      referrerKind: earning.referrerKind,
      referrerId: earning.referrerId,
      friendId: earning.friendId,
      kind: 'deduction',
      orderId: earning.orderId,
      amountPence: owed,
      fullPence: owed,
      availableAt: null,
      reference,
      at: ctx.now(),
    });
  } else if (owed > earlier.amountPence) {
    await repository.referralEarnings.update(earlier.id, { amountPence: owed });
  }
}

/** A card chargeback on a Shopper's payment: what its orders earned is worth nothing. */
export async function referralChargeback(
  ctx: ReferralContext,
  paymentIntentId: string,
): Promise<number> {
  let touched = 0;
  for (const row of await ctx.repository.referralEarnings.list()) {
    if (row.kind !== 'earning' || row.disputedAt) continue;
    const order = await ctx.repository.orders.findById(row.orderId);
    if (order?.stripePaymentIntentId !== paymentIntentId) continue;
    await reconcile(
      ctx,
      await ctx.repository.referralEarnings.update(row.id, { disputedAt: ctx.now() }),
    );
    touched += 1;
  }
  return touched;
}

/* ------------------------------------------------------------------ what somebody has */

const sum = (rows: ReadonlyArray<{ amountPence: number }>): number =>
  rows.reduce((total, row) => total + row.amountPence, 0);

/** What somebody has earned, is waiting for, can be paid and has been paid, up to date. */
export async function referralMoney(ctx: ReferralContext, kind: ReferralKind, id: string) {
  const store = ctx.repository.referralEarnings;
  for (const row of await store.listFor(kind, id)) {
    if (row.kind === 'earning') await reconcile(ctx, row);
  }
  const rows = await store.listFor(kind, id);
  const payments = await store.listPaymentsFor(kind, id);
  const now = ctx.now();
  const thisMonth = ukMonthKey(now);
  const earnings = rows.filter((row) => row.kind === 'earning');
  const deductions = rows.filter((row) => row.kind === 'deduction');
  const ready = earnings.filter((row) => row.availableAt!.getTime() <= now.getTime());
  const taken = sum(deductions) + sum(payments.filter((row) => row.status !== 'refused'));
  const net = sum(ready) - taken;
  return {
    rows,
    payments,
    /** Everything earned, after refunds. */
    earnedPence: sum(earnings) - sum(deductions),
    pendingPence: sum(earnings) - sum(ready),
    availablePence: Math.max(0, net),
    /** Refunds not yet covered by later earnings. */
    shortfallPence: Math.max(0, -net),
    paidPence: sum(payments.filter((row) => row.status === 'paid')),
    /** What was ready before this month began: what this month's payment is made of. */
    payablePence: Math.max(
      0,
      Math.min(net, sum(ready.filter((row) => ukMonthKey(row.availableAt!) < thisMonth)) - taken),
    ),
  };
}

const PAYMENT_WORDS: Record<ReferralPayment['status'], string> = {
  waiting_approval: 'waiting to be approved',
  approved: 'approved, and on its way',
  paid: 'paid',
  refused: 'not paid this month; the money is still yours',
};

/** "February 2027: £12.40 by bank transfer, paid. A bank fee of 20p was taken, so £12.20 was sent." */
function paymentWords(ctx: ReferralContext, row: ReferralPayment): string {
  const symbol = ctx.config.store.currencySymbol;
  const how = row.method === 'bank' ? 'bank transfer' : 'voucher';
  const fee =
    row.status === 'paid' && row.feePence > 0
      ? ` A bank fee of ${smallMoneyWords(row.feePence, symbol)} was taken, so ${formatPence(row.amountPence - row.feePence, symbol)} was sent.`
      : '';
  return `${monthWords(row.month)}: ${formatPence(row.amountPence, symbol)} by ${how}, ${PAYMENT_WORDS[row.status]}.${fee}`;
}

/**
 * The person's own referral page: their link and code, each friend by first name only with what
 * they have earned from them, the totals, the next level, and how they are paid. Never what
 * anybody ordered, when, or where they live: so no dates and no count of orders either.
 */
export async function myReferralEarnings(ctx: PayContext, kind: ReferralKind, id: string) {
  const settings = settingsOf(ctx);
  const account = await findAccount(ctx, kind, id);
  if (!account) throw new NotFoundError('account');
  const money = await referralMoney(ctx, kind, id);
  const symbol = ctx.config.store.currencySymbol;
  const referrals = await ctx.repository.referrals.listForReferrer(kind, id);
  const friends: Array<{ name: string; earnedPence: number }> = [];
  let counted = 0;
  for (const referral of referrals) {
    if (referral.joinedKind !== 'shopper' || !referral.earningsNoticeAt) {
      counted += 1;
      continue;
    }
    const friend = await findAccount(ctx, 'shopper', referral.joinedId);
    const theirs = money.rows.filter((row) => row.friendId === referral.joinedId);
    friends.push({
      name:
        !friend || friend.closed ? 'A friend who has left' : firstNameOf(friend.name) || 'A friend',
      earnedPence:
        sum(theirs.filter((row) => row.kind === 'earning')) -
        sum(theirs.filter((row) => row.kind === 'deduction')),
    });
  }
  const ordering = await orderingFriends(ctx, kind, id);
  const level = referralLevelFor(ordering, settings);
  const next = settings.levels.find((one) => one.fromFriends > ordering) ?? null;
  const details = await ctx.repository.referralEarnings.findPayDetails(kind, id);
  return {
    code: `${account.kind}-${account.code}`,
    link: referralLink(ctx.env.primaryOrigin ?? '', account),
    friends,
    /** Everybody else who joined: Runners, shops, organisations, and friends from before. */
    others: counted,
    earnedPence: money.earnedPence,
    pendingPence: money.pendingPence,
    availablePence: money.availablePence,
    paidPence: money.paidPence,
    holdDays: settings.holdDays,
    orderingFriends: ordering,
    pencePerOrder: level.pencePerOrder,
    nextLevelAt: next?.fromFriends ?? null,
    levelWords: referralLevelWords(ordering, settings, symbol),
    payWords: referralPayWords(settings, symbol),
    minimumPence: settings.payoutMinimumPence,
    feeMaximumPence: settings.bankFeeMaximumPence,
    payments: money.payments.map((row) => ({ id: row.id, words: paymentWords(ctx, row) })),
    payMethod: details ? { method: details.method, masked: details.masked } : null,
    /** False until the key is set: bank details are then refused, and only a voucher works. */
    bankAvailable: sealingKey(ctx.env.referralBankKey) !== null,
    termsVersion: REFERRAL_TERMS_VERSION,
  };
}

/* ------------------------------------------------------------------ how they are paid */

const NO_KEY =
  'We cannot take bank details safely just now, so we have not kept them. Please choose the voucher, or try again later.';

const ownerOf = (kind: ReferralKind, id: string): string => `referral-bank:${kind}:${id}`;

/** How somebody wants to be paid, with their yes to the terms. Bank details are sealed first. */
export async function setPayMethod(
  ctx: PayContext,
  kind: ReferralKind,
  id: string,
  input:
    | { method: 'voucher' }
    | { method: 'bank'; accountName: string; sortCode: string; accountNumber: string },
): Promise<ReferralPayDetails> {
  let sealed: string | null = null;
  let masked: string | null = null;
  if (input.method === 'bank') {
    const key = sealingKey(ctx.env.referralBankKey);
    if (!key) throw new BadRequestError(NO_KEY);
    const accountName = input.accountName.trim().replace(/\s+/g, ' ');
    const sortCode = sortCodeDigits(input.sortCode);
    const accountNumber = accountNumberDigits(input.accountNumber);
    if (accountName === '') throw new BadRequestError('Please give the name on the account.');
    if (!sortCode) throw new BadRequestError('A sort code has 6 numbers. Please check it.');
    if (!accountNumber) {
      throw new BadRequestError('An account number has 8 numbers. Please check it.');
    }
    sealed = seal(key, ownerOf(kind, id), JSON.stringify({ accountName, sortCode, accountNumber }));
    masked = `ending ${accountNumber.slice(-3)}`;
  }
  const at = ctx.now();
  return ctx.repository.referralEarnings.savePayDetails({
    accountKind: kind,
    accountId: id,
    method: input.method,
    sealed,
    masked,
    termsVersion: REFERRAL_TERMS_VERSION,
    termsAgreedAt: at,
    updatedAt: at,
  });
}

/* ------------------------------------------------------------------ the month's payments */

/**
 * Every hour. Puts up, once a month for each person, what was ready before the month began, when
 * it is at least the minimum and they have said how they want it; less carries over. Nobody is
 * added to a month that is waiting for his yes, so he only ever approves what he was told. Also
 * forgets the pay details of a business that has closed. Nothing is ever sent from here.
 */
export async function sweepReferralPayments(
  ctx: ReferralContext,
  log?: FastifyBaseLogger,
): Promise<number> {
  const store = ctx.repository.referralEarnings;
  const open: ReferralPayDetails[] = [];
  for (const details of await store.listPayDetails()) {
    const account = await findAccount(ctx, details.accountKind, details.accountId);
    if (account && !account.closed) open.push(details);
    else await store.deletePayDetails(details.accountKind, details.accountId);
  }
  const settings = settingsOf(ctx);
  if (!settings.enabled) return 0;
  const month = ukMonthKey(ctx.now());
  const waiting = (await store.listPayments()).some(
    (row) => row.month === month && row.status === 'waiting_approval',
  );
  if (waiting) return 0;
  const made: ReferralPayment[] = [];
  for (const { accountKind, accountId, method } of open) {
    try {
      if (await isDemo(ctx, accountKind, accountId)) continue;
      const { payablePence } = await referralMoney(ctx, accountKind, accountId);
      if (payablePence < settings.payoutMinimumPence) continue;
      const row = await store.createPayment({
        referrerKind: accountKind,
        referrerId: accountId,
        month,
        amountPence: payablePence,
        method,
        createdAt: ctx.now(),
      });
      if (row) made.push(row);
    } catch (failure) {
      log?.warn(
        { err: failure, kind: accountKind, id: accountId },
        'A referral payment could not be put up',
      );
    }
  }
  if (made.length === 0) return 0;
  const people = made.length === 1 ? '1 person' : `${made.length} people`;
  await askOwner(
    ctx,
    {
      kind: 'referral_payments',
      subjectId: month,
      summary: `Referral earnings for ${monthWords(month)} are ready: ${people}, ${formatPence(sum(made), ctx.config.store.currencySymbol)} in all. Approve them to put them on your list to pay. Nothing is sent until you pay each one yourself.`,
      options: 'decide',
      again: true,
    },
    log,
  );
  return made.length;
}

/** Only the founder, signed in as himself, approves or pays referral earnings (ruling 108). */
export function assertFounderPays(actor: Pick<StaffActor, 'isOwner' | 'id'>): void {
  if (!actor.isOwner || !actor.id) {
    throw new ForbiddenError('Only the founder approves and pays referral earnings.');
  }
}

async function paymentAt(
  ctx: ReferralContext,
  id: string,
  status: ReferralPayment['status'],
  words: string,
): Promise<ReferralPayment> {
  const row = await ctx.repository.referralEarnings.findPayment(id);
  if (!row) throw new NotFoundError('payment');
  if (row.status !== status) throw new ConflictError(words);
  return row;
}

/** The founder's yes or no to one payment that is waiting. */
export async function decideReferralPayment(
  ctx: ReferralContext,
  id: string,
  approve: boolean,
  by: string,
): Promise<{ message: string }> {
  const row = await ctx.repository.referralEarnings.findPayment(id);
  if (!row) throw new NotFoundError('payment');
  // An approved one can still be refused, until it is paid: a refund may have come since.
  const from = !approve && row.status === 'approved' ? 'approved' : 'waiting_approval';
  const moved = await ctx.repository.referralEarnings.movePayment(id, from, {
    status: approve ? 'approved' : 'refused',
    decidedAt: ctx.now(),
    decidedBy: by,
  });
  if (!moved) throw new ConflictError('That payment has already been decided.');
  const money = formatPence(row.amountPence, ctx.config.store.currencySymbol);
  return {
    message: approve
      ? `${money} is approved. It is on your list to pay. Nothing has been sent.`
      : `${money} is not paid this month. It stays theirs, for next month.`,
  };
}

/** His yes or no to a whole month, from Ozi's desk. */
export async function decideReferralMonth(
  ctx: ReferralContext,
  month: string,
  approve: boolean,
  by: string,
): Promise<void> {
  for (const row of await ctx.repository.referralEarnings.listPayments()) {
    if (row.month !== month || row.status !== 'waiting_approval') continue;
    await decideReferralPayment(ctx, row.id, approve, by);
  }
}

/** The staff list: who, how much, how, and how it stands. Bank details only ever masked. */
export async function referralPaymentList(ctx: ReferralContext) {
  const rows = [];
  for (const row of await ctx.repository.referralEarnings.listPayments()) {
    const account = await findAccount(ctx, row.referrerKind, row.referrerId);
    const settled = row.status === 'paid' || row.status === 'refused';
    const details = settled
      ? null
      : await ctx.repository.referralEarnings.findPayDetails(row.referrerKind, row.referrerId);
    rows.push({
      id: row.id,
      name: !account || account.closed ? 'Closed account' : account.name,
      kind: row.referrerKind,
      month: row.month,
      monthWords: monthWords(row.month),
      amountPence: row.amountPence,
      feePence: row.feePence,
      // Until it is paid, however they want it now.
      method: settled ? row.method : (details?.method ?? null),
      masked: details?.masked ?? null,
      status: row.status,
      decidedBy: row.decidedBy,
      paidAt: row.paidAt,
    });
  }
  return rows;
}

/** An approved payment ready to go: still covered after any refund since, and still wanted so. */
async function readyToPay(ctx: ReferralContext, id: string, method: ReferralPayment['method']) {
  const row = await paymentAt(ctx, id, 'approved', 'That payment is not waiting to be paid.');
  const { shortfallPence } = await referralMoney(ctx, row.referrerKind, row.referrerId);
  if (shortfallPence > 0) {
    throw new ConflictError(
      'A refund since it was approved leaves less than this payment. Please refuse it; what is left is put up next month.',
    );
  }
  const details = await ctx.repository.referralEarnings.findPayDetails(
    row.referrerKind,
    row.referrerId,
  );
  if (!details) {
    throw new ConflictError('They have taken away how they want to be paid. Please refuse it.');
  }
  if (details.method !== method) {
    throw new ConflictError(
      details.method === 'voucher'
        ? 'They have asked for a voucher instead of a bank transfer.'
        : 'They have asked for a bank transfer instead of a voucher.',
    );
  }
  return { row, details };
}

/** The bank details in full, for the founder alone, only for an approved payment he is paying. */
export async function bankDetailsToPay(
  ctx: PayContext,
  id: string,
): Promise<{ accountName: string; sortCode: string; accountNumber: string; amountPence: number }> {
  const { row, details } = await readyToPay(ctx, id, 'bank');
  const key = sealingKey(ctx.env.referralBankKey);
  const opened =
    key && details.sealed
      ? unseal(key, ownerOf(row.referrerKind, row.referrerId), details.sealed)
      : null;
  if (!opened) {
    throw new ConflictError(
      'These bank details cannot be opened with the key that is set now. Please ask the person to type them in again.',
    );
  }
  const bank = JSON.parse(opened) as {
    accountName: string;
    sortCode: string;
    accountNumber: string;
  };
  return {
    accountName: bank.accountName,
    sortCode: bank.sortCode.replace(/(\d\d)(\d\d)(\d\d)/, '$1-$2-$3'),
    accountNumber: bank.accountNumber,
    amountPence: row.amountPence,
  };
}

/** He has sent the transfer: the fee it really cost, never more than they were told. */
export async function markReferralPaid(
  ctx: ReferralContext,
  id: string,
  feePence: number,
  by: string,
): Promise<{ message: string }> {
  const most = settingsOf(ctx).bankFeeMaximumPence;
  const symbol = ctx.config.store.currencySymbol;
  if (!Number.isInteger(feePence) || feePence < 0 || feePence > most) {
    throw new BadRequestError(
      `The fee can be from 0p to ${smallMoneyWords(most, symbol)}, because that is what people are told.`,
    );
  }
  const { row } = await readyToPay(ctx, id, 'bank');
  const moved = await ctx.repository.referralEarnings.movePayment(id, 'approved', {
    status: 'paid',
    method: 'bank',
    feePence,
    paidAt: ctx.now(),
    paidBy: by,
  });
  if (!moved) throw new ConflictError('That payment is not waiting to be paid.');
  return {
    message: `Marked paid: ${formatPence(row.amountPence - feePence, symbol)} sent, and a fee of ${smallMoneyWords(feePence, symbol)}.`,
  };
}

/** He has bought the voucher: its code goes to their inbox, and the payment is paid. No fee. */
export async function payReferralByVoucher(
  ctx: PayContext & Partial<Pick<AppContext, 'sendText' | 'sendPush'>>,
  id: string,
  input: { code: string; link?: string | null; actor: StaffActor; by: string },
  log?: FastifyBaseLogger,
): Promise<{ message: string }> {
  const { row } = await readyToPay(ctx, id, 'voucher');
  // Sent before, but not marked paid: never a second voucher for one payment.
  const before = await ctx.repository.vouchers.findByLevel(`payment:${row.id}`);
  const sent = before
    ? { message: 'That voucher had already been sent. The payment is now marked paid.' }
    : await deliverVoucher(
        ctx,
        {
          levelId: `payment:${row.id}`,
          accountKind: row.referrerKind,
          accountId: row.referrerId,
          label: `${formatPence(row.amountPence, ctx.config.store.currencySymbol)} voucher`,
          rewardPence: row.amountPence,
        },
        input,
        log,
      );
  await ctx.repository.referralEarnings.movePayment(id, 'approved', {
    status: 'paid',
    method: 'voucher',
    paidAt: ctx.now(),
    paidBy: input.by,
  });
  return { message: sent.message };
}
