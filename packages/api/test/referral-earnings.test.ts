/**
 * Customer referral earnings (Anthony, 1 January 2027, ruling 108): what a friend's order earns,
 * the hold, refunds and chargebacks; who never earns; the page, which names friends by first name
 * only; bank details sealed, masked and refused without a key; the month's payments, approved and
 * paid by the founder alone; and, switched off, everything exactly as it was.
 */
import { randomBytes } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Order, ReferralKind } from '../src/domain.js';
import { seal, sealingKey, unseal } from '../src/lib/seal.js';
import { knowledgeText, serviceFacts } from '../src/lib/language-model.js';
import { fillIn, loadPhraseBook } from '../src/lib/phrases.js';
import {
  creditReferralEarning,
  referralChargeback,
  referralMoney,
  sweepReferralPayments,
} from '../src/services/referral-earnings.js';
import { buildTestApp, signUpRunner, signUpShopper, STAFF, type TestHarness } from './helpers.js';
import { dirname } from 'node:path';
import { storeConfigPath } from '@aldilivery/core/node';

const KEY = randomBytes(32).toString('base64');
const START = new Date('2027-01-10T10:00:00.000Z');

let harness: TestHarness;
let count = 0;

async function open(on = true, key: string | undefined = KEY) {
  harness = await buildTestApp(START, {
    referralEarnings: on,
    env: { referralBankKey: key },
  });
}

beforeEach(() => open());
afterEach(async () => {
  await harness.close();
});

const call = (
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  headers: Record<string, string> = {},
  payload?: object,
) => harness.app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
const ctx = () => harness.app.ctx;
const days = (n: number) => harness.setNow(new Date(harness.now().getTime() + n * 86_400_000));

async function handleOf(id: string) {
  return (await harness.repository.shoppers.findById(id))!.handle;
}

/** A friend who signed up through the link, told what the person who invited them sees. */
async function friendOf(via: string, name = 'Bea Brown', told = true): Promise<string> {
  count += 1;
  const made = await call(
    'POST',
    '/shoppers',
    {},
    {
      displayName: name,
      phone: `+4477009${String(10_000 + count)}`,
      joinedVia: via,
      ...(told ? { referralNotice: true } : {}),
    },
  );
  expect(made.statusCode, made.body).toBe(201);
  return made.json().shopper.id as string;
}

async function order(shopperId: string, patch: Partial<Order> = {}): Promise<Order> {
  const made = await harness.repository.orders.create({
    shopperId,
    status: 'delivered',
    goodsEstimatePence: 2000,
    feePence: 699,
    totalEstimatePence: 3000,
    deliveryAddress: '1 Secret Street, Gillingham ME7 1AA',
    items: [],
  });
  return harness.repository.orders.update(made.id, {
    deliveredAt: harness.now(),
    ...patch,
  } as never);
}

async function deliver(shopperId: string, patch: Partial<Order> = {}): Promise<Order> {
  const made = await order(shopperId, patch);
  await creditReferralEarning(ctx(), made);
  return made;
}

async function owner(): Promise<Record<string, string>> {
  await call('POST', '/staff/owner', STAFF, {
    name: 'Anthony',
    username: 'anthony',
    password: 'a long password',
    passcode: '123456#',
  });
  const signedIn = await call(
    'POST',
    '/staff/sign-in',
    { 'cf-ipcountry': 'GB' },
    { username: 'anthony', password: 'a long password', passcode: '123456#', remember: true },
  );
  return { 'x-staff-token': signedIn.json().token as string };
}

async function manager(): Promise<Record<string, string>> {
  const made = await call('POST', '/staff/team', STAFF, {
    name: 'Ola',
    username: 'ola',
    role: 'operations_manager',
  });
  const password = made.json().password as string;
  const token = (await call('POST', '/staff/sign-in', {}, { username: 'ola', password })).json()
    .token as string;
  return { 'x-staff-token': token };
}

const money = (kind: ReferralKind, id: string) => referralMoney(ctx(), kind, id);

async function ada() {
  const me = await signUpShopper(harness, { displayName: 'Ada Okoro', phone: '+447700900500' });
  return { ...me, via: `shopper:${await handleOf(me.shopperId)}` };
}

/** Earned straight into the ledger, for tests about being paid. */
async function earned(kind: ReferralKind, id: string, pence: number, at = harness.now()) {
  count += 1;
  const friend = await friendOf(`${kind}:${await handleOf(id)}`);
  const made = await order(friend);
  await harness.repository.referralEarnings.add({
    referrerKind: kind,
    referrerId: id,
    friendId: friend,
    kind: 'earning',
    orderId: made.id,
    amountPence: pence,
    fullPence: pence,
    availableAt: at,
    reference: `earning:${made.id}`,
    at,
  });
  return made;
}

const BANK = {
  method: 'bank',
  termsAgreed: true,
  accountName: 'Ada Okoro',
  sortCode: '12-34-56',
  accountNumber: '87654321',
};

describe('earning', () => {
  it('earns 10p when a friend’s order is delivered through the app, once, pending 30 days', async () => {
    const me = await ada();
    const friend = await friendOf(me.via);
    const runner = await signUpRunner(harness);
    const job = await order(friend, { status: 'delivering', runnerId: runner.runnerId } as never);
    const done = await call('POST', `/orders/${job.id}/status`, runner.authHeader, {
      status: 'delivered',
    });
    expect(done.statusCode, done.body).toBe(200);
    await creditReferralEarning(ctx(), job);
    expect(await money('shopper', me.shopperId)).toMatchObject({
      earnedPence: 10,
      pendingPence: 10,
      availablePence: 0,
    });
    days(31);
    expect(await money('shopper', me.shopperId)).toMatchObject({
      pendingPence: 0,
      availablePence: 10,
    });
  });

  it('pays a Runner for their friends too', async () => {
    const runner = await signUpRunner(harness);
    const code = (await harness.repository.runners.findById(runner.runnerId))!.referralCode;
    await deliver(await friendOf(`runner:${code}`));
    expect((await money('runner', runner.runnerId)).earnedPence).toBe(10);
  });

  it('goes up to 15p for 12 months at the tenth friend with an order', async () => {
    const me = await ada();
    const first = await friendOf(me.via);
    await deliver(first);
    for (let n = 0; n < 8; n += 1) await deliver(await friendOf(me.via));
    expect((await money('shopper', me.shopperId)).earnedPence).toBe(90);
    await deliver(await friendOf(me.via));
    expect((await money('shopper', me.shopperId)).earnedPence).toBe(105);
    // The first friend, eight months on: past 6 months, inside 12.
    days(240);
    await deliver(first);
    expect((await money('shopper', me.shopperId)).earnedPence).toBe(120);
    days(160);
    await deliver(first);
    expect((await money('shopper', me.shopperId)).earnedPence).toBe(120);
  });

  it('stops after 6 months on the first level', async () => {
    const me = await ada();
    const friend = await friendOf(me.via);
    days(190);
    await deliver(friend);
    expect((await money('shopper', me.shopperId)).earnedPence).toBe(0);
  });

  it('counts a split order once, when the whole of it is delivered', async () => {
    const me = await ada();
    const friend = await friendOf(me.via);
    const whole = await order(friend, {
      status: 'delivering',
      deliveredAt: null,
      splitAt: harness.now(),
    });
    const part = await order(friend, { splitParentId: whole.id } as never);
    await creditReferralEarning(ctx(), part);
    expect((await money('shopper', me.shopperId)).earnedPence).toBe(0);
    await harness.repository.orders.update(whole.id, {
      status: 'delivered',
      deliveredAt: harness.now(),
    });
    await creditReferralEarning(ctx(), part);
    await creditReferralEarning(ctx(), whole);
    expect((await money('shopper', me.shopperId)).earnedPence).toBe(10);
  });

  it('gives nothing for cancelled, demo, or untold friends, or a closed or demo account', async () => {
    const me = await ada();
    const friend = await friendOf(me.via);
    await deliver(friend, { status: 'cancelled' });
    await deliver(friend, { isDemo: true });
    await deliver(await friendOf(me.via, 'Early Bird', false));
    await harness.repository.shoppers.update(friend, { isDemo: true } as never);
    await deliver(friend);
    expect((await money('shopper', me.shopperId)).earnedPence).toBe(0);
    await harness.repository.shoppers.update(friend, { isDemo: false } as never);
    await harness.repository.retention.eraseShopper(me.shopperId, harness.now());
    await deliver(friend);
    expect(await harness.repository.referralEarnings.list()).toHaveLength(0);
  });

  it('never pays somebody for themselves, by phone number', async () => {
    const runner = await signUpRunner(harness, { phone: '+447700900777' });
    const code = (await harness.repository.runners.findById(runner.runnerId))!.referralCode;
    await call(
      'POST',
      '/shoppers',
      {},
      {
        displayName: 'Same Person',
        phone: '+447700900777',
        joinedVia: `runner:${code}`,
        referralNotice: true,
      },
    );
    expect(await harness.repository.referrals.list()).toHaveLength(0);
  });

  it('follows refunds: smaller while pending, a deduction after, nothing on a chargeback', async () => {
    const me = await ada();
    const friend = await friendOf(me.via);
    const half = await deliver(friend);
    await harness.repository.orders.update(half.id, { goodwillRefundedPence: 1500 });
    expect((await money('shopper', me.shopperId)).earnedPence).toBe(5);
    const later = await deliver(friend);
    const charged = await deliver(friend, { stripePaymentIntentId: 'pi_friend' });
    days(31);
    expect((await money('shopper', me.shopperId)).availablePence).toBe(25);
    await harness.repository.orders.update(later.id, { status: 'refunded' });
    expect(await money('shopper', me.shopperId)).toMatchObject({
      availablePence: 15,
      earnedPence: 15,
    });
    expect(await referralChargeback(ctx(), 'pi_friend')).toBe(1);
    expect((await money('shopper', me.shopperId)).availablePence).toBe(5);
    expect(charged.id).toBeTruthy();
  });
});

describe('the page', () => {
  it('shows friends by first name with what they earned, and nothing else about them', async () => {
    const me = await ada();
    const friend = await friendOf(me.via, 'Bea Brown');
    await friendOf(me.via, 'Early Bird', false);
    const made = await deliver(friend);
    const answer = await call('GET', '/referrals/me/earnings', me.authHeader);
    const { earnings } = answer.json();
    expect(earnings.friends).toEqual([{ name: 'Bea', earnedPence: 10 }]);
    expect(earnings).toMatchObject({ others: 1, pendingPence: 10, orderingFriends: 1 });
    expect(earnings.levelWords).toContain('1 of 10 friends');
    for (const secret of ['Brown', 'Early', 'Secret', friend, made.id, 'ME7', '2027-01-10T']) {
      expect(answer.body).not.toContain(secret);
    }
    await harness.repository.retention.eraseShopper(friend, harness.now());
    const after = (await call('GET', '/referrals/me/earnings', me.authHeader)).json().earnings;
    expect(after.friends).toEqual([{ name: 'A friend who has left', earnedPence: 10 }]);
  });

  it('is only for somebody signed in', async () => {
    expect((await call('GET', '/referrals/me/earnings')).statusCode).toBe(401);
  });
});

describe('bank details', () => {
  it('are sealed, tied to the account, masked, and go with the account', async () => {
    const me = await ada();
    const saved = await call('POST', '/referrals/me/pay-method', me.authHeader, BANK);
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().message).toContain('ending 321');
    const row = (await harness.repository.referralEarnings.findPayDetails(
      'shopper',
      me.shopperId,
    ))!;
    expect(JSON.stringify(row)).not.toMatch(/87654321|123456|Okoro/);
    const page = await call('GET', '/referrals/me/earnings', me.authHeader);
    expect(page.json().earnings.payMethod).toEqual({ method: 'bank', masked: 'ending 321' });
    expect(page.body).not.toMatch(/87654321|12-34-56|123456/);
    await harness.repository.retention.eraseShopper(me.shopperId, harness.now());
    expect(
      await harness.repository.referralEarnings.findPayDetails('shopper', me.shopperId),
    ).toBeNull();
  });

  it('cannot be opened with another key or for another account', () => {
    const key = sealingKey(KEY)!;
    const sealed = seal(key, 'a', 'secret');
    expect(unseal(key, 'a', sealed)).toBe('secret');
    expect(unseal(key, 'b', sealed)).toBeNull();
    expect(unseal(randomBytes(32), 'a', sealed)).toBeNull();
    expect(sealingKey('too short')).toBeNull();
    expect(sealingKey(undefined)).toBeNull();
  });

  it('are refused plainly when the key is not set, and a voucher still works', async () => {
    await harness.close();
    harness = await buildTestApp(START, { referralEarnings: true });
    const me = await ada();
    const refused = await call('POST', '/referrals/me/pay-method', me.authHeader, BANK);
    expect(refused.statusCode).toBe(400);
    expect(refused.body).toContain('cannot take bank details safely');
    expect(await harness.repository.referralEarnings.listPayDetails()).toHaveLength(0);
    const voucher = { method: 'voucher', termsAgreed: true };
    expect(
      (await call('POST', '/referrals/me/pay-method', me.authHeader, voucher)).statusCode,
    ).toBe(200);
  });

  it('are checked, need the tick, and never reach the audit log', async () => {
    const runner = await signUpRunner(harness);
    const send = (patch: object) =>
      call('POST', '/referrals/me/pay-method', runner.authHeader, { ...BANK, ...patch });
    expect((await send({ sortCode: '12-34' })).body).toContain('6 numbers');
    expect((await send({ accountNumber: '123' })).body).toContain('8 numbers');
    expect((await send({ termsAgreed: false })).statusCode).toBe(400);
    expect((await send({})).statusCode).toBe(200);
    const log = JSON.stringify(await harness.repository.audit.list({ limit: 100 }));
    expect(log).toContain('/referrals/me/pay-method');
    expect(log).not.toMatch(/87654321|12-34-56|Okoro/);
    expect((await call('DELETE', '/referrals/me/pay-method', runner.authHeader)).statusCode).toBe(
      200,
    );
    expect(await harness.repository.referralEarnings.listPayDetails()).toHaveLength(0);
  });
});

describe('the month’s payments', () => {
  it('puts up £10 or more from before the month, once, for the founder’s yes alone', async () => {
    const me = await ada();
    await call('POST', '/referrals/me/pay-method', me.authHeader, BANK);
    await earned('shopper', me.shopperId, 999);
    harness.setNow(new Date('2027-02-01T09:00:00Z'));
    expect(await sweepReferralPayments(ctx())).toBe(0);
    // Ready in February: waits for March.
    await earned('shopper', me.shopperId, 500);
    expect(await sweepReferralPayments(ctx())).toBe(0);
    harness.setNow(new Date('2027-03-01T09:00:00Z'));
    expect(await sweepReferralPayments(ctx())).toBe(1);
    expect(await sweepReferralPayments(ctx())).toBe(0);
    expect((await money('shopper', me.shopperId)).availablePence).toBe(0);

    const staff = await manager();
    const boss = await owner();
    const list = (await call('GET', '/staff/referral-payments', staff)).json();
    expect(list.mayPay).toBe(false);
    expect(list.payments[0]).toMatchObject({
      name: 'Ada Okoro',
      amountPence: 1499,
      masked: 'ending 321',
      status: 'waiting_approval',
    });
    const id = list.payments[0].id as string;
    const url = `/staff/referral-payments/${id}`;
    for (const who of [staff, STAFF]) {
      expect((await call('POST', `${url}/approve`, who, {})).statusCode).toBe(403);
      expect((await call('GET', `${url}/bank`, who)).statusCode).toBe(403);
      expect((await call('POST', `${url}/paid`, who, { feePence: 0 })).statusCode).toBe(403);
    }
    // Not before he has approved it.
    expect((await call('GET', `${url}/bank`, boss)).statusCode).toBe(409);

    // His yes, on Ozi's desk; the staff key cannot give it.
    const matter = (
      await harness.repository.ownerDesk.findMattersFor('referral_payments', '2027-03')
    )[0]!;
    expect(matter.summary).toContain('1 person, £14.99');
    const decide = (who: Record<string, string>) =>
      call('POST', `/staff/desk/${matter.id}`, who, { choice: 'approve' });
    expect((await decide(STAFF)).statusCode).toBe(403);
    const yes = await decide(boss);
    expect(yes.statusCode, yes.body).toBe(200);

    const bank = await call('GET', `${url}/bank`, boss);
    expect(bank.headers['cache-control']).toBe('no-store');
    expect(bank.json().bank).toEqual({
      accountName: 'Ada Okoro',
      sortCode: '12-34-56',
      accountNumber: '87654321',
      amountPence: 1499,
    });
    expect((await call('POST', `${url}/paid`, boss, { feePence: 21 })).statusCode).toBe(400);
    const paid = await call('POST', `${url}/paid`, boss, { feePence: 20 });
    expect(paid.json().message).toContain('£14.79 sent');
    expect((await call('POST', `${url}/paid`, boss, { feePence: 20 })).statusCode).toBe(409);
    expect((await call('GET', `${url}/bank`, boss)).statusCode).toBe(409);
    const page = (await call('GET', '/referrals/me/earnings', me.authHeader)).json().earnings;
    expect(page.paidPence).toBe(1499);
    expect(page.payments[0].words).toBe(
      'March 2027: £14.99 by bank transfer, paid. A bank fee of 20p was taken, so £14.79 was sent.',
    );
    const log = JSON.stringify(await harness.repository.audit.list({ limit: 200 }));
    expect(log).toContain('referrals.bank-opened');
    expect(log).not.toMatch(/87654321|12-34-56/);
  });

  it('refuses to pay more than is left after a refund, and a no keeps the money theirs', async () => {
    const me = await ada();
    await call('POST', '/referrals/me/pay-method', me.authHeader, BANK);
    const made = await earned('shopper', me.shopperId, 1200);
    harness.setNow(new Date('2027-02-01T09:00:00Z'));
    await sweepReferralPayments(ctx());
    const boss = await owner();
    const id = (await harness.repository.referralEarnings.listPayments())[0]!.id;
    await call('POST', `/staff/referral-payments/${id}/approve`, boss, {});
    await harness.repository.orders.update(made.id, { status: 'refunded' });
    const bank = await call('GET', `/staff/referral-payments/${id}/bank`, boss);
    expect(bank.statusCode).toBe(409);
    expect(bank.body).toContain('A refund since');
    await harness.repository.orders.update(made.id, { status: 'delivered' });
    await call('POST', `/staff/referral-payments/${id}/refuse`, boss, {});
    // Not again the same month.
    expect(await sweepReferralPayments(ctx())).toBe(0);
  });

  it('pays by voucher into the inbox, once, with no fee', async () => {
    const me = await ada();
    await call('POST', '/referrals/me/pay-method', me.authHeader, {
      method: 'voucher',
      termsAgreed: true,
    });
    await earned('shopper', me.shopperId, 1050);
    harness.setNow(new Date('2027-02-01T09:00:00Z'));
    await sweepReferralPayments(ctx());
    const boss = await owner();
    const id = (await harness.repository.referralEarnings.listPayments())[0]!.id;
    const url = `/staff/referral-payments/${id}`;
    await call('POST', `${url}/approve`, boss, {});
    expect((await call('GET', `${url}/bank`, boss)).statusCode).toBe(409);
    const sent = await call('POST', `${url}/voucher`, boss, { code: 'ABCD-EFGH-1234' });
    expect(sent.statusCode, sent.body).toBe(200);
    expect(await harness.repository.vouchers.listFor('shopper', me.shopperId)).toHaveLength(1);
    expect((await call('POST', `${url}/voucher`, boss, { code: 'WXYZ-1234' })).statusCode).toBe(
      409,
    );
    expect((await money('shopper', me.shopperId)).paidPence).toBe(1050);
    expect(JSON.stringify(await harness.repository.audit.list({ limit: 200 }))).not.toContain(
      'ABCD-EFGH',
    );
  });
});

describe('switched off', () => {
  it('earns, shows, takes and says nothing, and the voucher levels are as they were', async () => {
    await harness.close();
    await open(false);
    const me = await ada();
    const friend = await friendOf(me.via);
    expect((await harness.repository.referrals.list())[0]!.earningsNoticeAt ?? null).toBeNull();
    await deliver(friend);
    expect(await harness.repository.referralEarnings.list()).toHaveLength(0);
    expect((await call('GET', '/referrals/me/earnings', me.authHeader)).json()).toEqual({
      earnings: null,
    });
    expect((await call('POST', '/referrals/me/pay-method', me.authHeader, BANK)).statusCode).toBe(
      400,
    );
    expect(await sweepReferralPayments(ctx())).toBe(0);
    for (let n = 0; n < 19; n += 1) await order(await friendOf(me.via));
    const mine = (await call('GET', '/referrals/me', me.authHeader)).json();
    expect(mine.referrals.earned[0].label).toBe('£10 voucher');
    expect(serviceFacts(harness.config)).not.toContain('Referral earnings');
    expect(knowledgeText(harness.config)).toContain('20\nactive referrals for a £10.00 voucher');
  });
});

describe('the voucher levels and what Ozi says, while it is on', () => {
  it('reaches no new voucher level, and Ozi answers about earnings', async () => {
    const me = await ada();
    for (let n = 0; n < 20; n += 1) await order(await friendOf(me.via));
    const mine = (await call('GET', '/referrals/me', me.authHeader)).json();
    expect(mine.referrals.earned).toEqual([]);
    expect(serviceFacts(harness.config)).toContain('10p on each order a friend has delivered');
    const known = knowledgeText(harness.config);
    expect(known).toContain('Referral earnings page');
    expect(known).not.toMatch(/reward level|\{\{/);
    const book = loadPhraseBook(dirname(storeConfigPath()), undefined, true);
    for (const list of Object.values(book.collections)) {
      for (const phrase of list) {
        for (const reply of phrase.replies) {
          expect(reply).not.toMatch(/\{(referralLevels|firstReward|firstLevel|activeShare)\}/);
          const said = fillIn(reply, harness.config, 'sir');
          if (/\{earn/.test(reply)) expect(said.length).toBeLessThan(500);
        }
      }
    }
  });
});
