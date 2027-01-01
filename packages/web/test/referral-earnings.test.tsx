/**
 * Customer referral earnings on the screen (Anthony, 1 January 2027, ruling 108): the page, the
 * card, being told at sign-up, choosing how to be paid, the founder paying, the words in the terms
 * and privacy page; and none of it while the scheme is off.
 */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../src/App';
import { ReferralCard } from '../src/components/ReferralCard';
import { ReferralPayments } from '../src/components/ReferralPayments';
import { storeConfig } from '../src/config';
import type { ReferralEarningsView, StaffReferralPayments } from '../src/lib/api';
import { screenSnapshot } from '../src/lib/screen';
import { writeToken } from '../src/lib/session';
import { fakeReferrals, stubApi } from './setup';

const earnings = storeConfig.referrals.earnings as { enabled: boolean };
const LINK = 'https://example.test/join?via=shopper-margaret';

const PAGE: ReferralEarningsView = {
  code: 'shopper-margaret',
  link: LINK,
  friends: [
    { name: 'Bea', earnedPence: 40 },
    { name: 'Dan', earnedPence: 0 },
  ],
  others: 2,
  earnedPence: 1240,
  pendingPence: 40,
  availablePence: 1200,
  paidPence: 0,
  holdDays: 30,
  orderingFriends: 3,
  pencePerOrder: 10,
  nextLevelAt: 10,
  levelWords: 'You earn 10p. 3 of 10 friends have had an order.',
  payWords: 'We pay once a month.',
  minimumPence: 1000,
  feeMaximumPence: 20,
  payments: [{ id: 'p1', words: 'February 2027: £12.00 by bank transfer, paid.' }],
  payMethod: null,
  bankAvailable: true,
  termsVersion: '2027-01-01',
};

const answer = (body: unknown, status = 200): Response =>
  ({
    ok: status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => Promise.resolve(body),
  }) as unknown as Response;

/** These paths answered first; everything else as the ordinary stand-in does. */
function stub(paths: Record<string, unknown>) {
  const sent: Array<{ method: string; path: string; body: unknown }> = [];
  stubApi();
  const ordinary = globalThis.fetch;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url)
        .replace(/^https?:\/\/[^/]+/, '')
        .replace(/^\/api(?=\/|$)/, '');
      const method = init?.method ?? 'GET';
      sent.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const found = paths[`${method} ${path}`];
      return found === undefined ? ordinary(url, init) : answer(found);
    }),
  );
  return sent;
}

async function noViolations(): Promise<void> {
  const results = await axe.run(document.body, {
    rules: { 'color-contrast': { enabled: false } },
  } as axe.RunOptions);
  expect(results.violations.map((violation) => violation.id)).toEqual([]);
}

const at = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  earnings.enabled = true;
});
afterEach(() => {
  earnings.enabled = false;
  vi.unstubAllGlobals();
});

describe('the referral earnings page', () => {
  it('shows the money, each friend by first name, the level, and has no barriers', async () => {
    writeToken('a-token');
    stub({ 'GET /referrals/me/earnings': { earnings: PAGE } });
    at('/referrals?as=shopper');
    expect(await screen.findByText('Bea: £0.40 earned')).toBeInTheDocument();
    expect(screen.getByText('Ready to be paid: £12.00')).toBeInTheDocument();
    expect(screen.getByText('Your code: shopper-margaret')).toBeInTheDocument();
    expect(screen.getByText(/2 others have joined/)).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '3 of 10 friends');
    expect(screen.getByText(/you would get at least £11.80/)).toBeInTheDocument();
    await noViolations();
  });

  it('takes bank details only with the tick, and sends them nowhere else', async () => {
    writeToken('a-token');
    const sent = stub({
      'GET /referrals/me/earnings': { earnings: PAGE },
      'POST /referrals/me/pay-method': { message: 'Thank you. To the account ending 321.' },
    });
    const user = userEvent.setup({ delay: null });
    at('/referrals?as=shopper');
    await user.click(await screen.findByRole('button', { name: 'Pay me by bank transfer' }));
    await user.type(screen.getByLabelText('Name on the account'), 'Margaret Jones');
    await user.type(screen.getByLabelText('Sort code, 6 numbers'), '12-34-56');
    await user.type(screen.getByLabelText('Account number, 8 numbers'), '87654321');
    await noViolations();
    expect(JSON.stringify(screenSnapshot())).not.toMatch(/87654321|12-34-56|Jones/);
    await user.click(screen.getByRole('button', { name: 'Save my bank details' }));
    expect(await screen.findByText(/Please tick to agree/)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Save my bank details' }));
    expect(await screen.findByText(/To the account ending 321/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Account number, 8 numbers')).toBeNull();
    const posts = sent.filter((one) => JSON.stringify(one.body ?? '').includes('87654321'));
    expect(posts.map((one) => one.path)).toEqual(['/referrals/me/pay-method']);
  });

  it('offers only the voucher when bank details cannot be taken safely', async () => {
    writeToken('a-token');
    stub({ 'GET /referrals/me/earnings': { earnings: { ...PAGE, bankAvailable: false } } });
    at('/referrals?as=shopper');
    expect(await screen.findByText(/cannot take bank details just now/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pay me by bank transfer' })).toBeNull();
  });
});

describe('the card', () => {
  const card = () =>
    render(
      <MemoryRouter>
        <ReferralCard as="shopper" onNews={() => undefined} />
      </MemoryRouter>,
    );

  it('leads to the page, drops the voucher levels, and shares a message that begins "Ad:"', async () => {
    const share = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', Object.assign(Object.create(window.navigator), { share }));
    stub({ 'GET /referrals/me': fakeReferrals(LINK) });
    const user = userEvent.setup({ delay: null });
    card();
    expect(await screen.findByRole('link', { name: 'See my referral earnings' })).toHaveAttribute(
      'href',
      '/referrals?as=shopper',
    );
    expect(screen.queryByText('Reward levels')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Share my referral link' }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect((share.mock.calls as unknown as Array<[{ text: string }]>)[0]![0].text).toMatch(/^Ad: /);
  });

  it('is as it was while the scheme is off', async () => {
    earnings.enabled = false;
    stub({ 'GET /referrals/me': fakeReferrals(LINK) });
    card();
    expect(await screen.findByText('Reward levels')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'See my referral earnings' })).toBeNull();
  });
});

describe('being told', () => {
  it('says at sign-up what whoever invited them sees, and says so to the server', async () => {
    const sent = stub({});
    const user = userEvent.setup({ delay: null });
    at('/sign-up');
    expect(await screen.findByText(/They see your first name/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Your name'), 'Bea');
    await user.type(screen.getByLabelText('Your phone number'), '07700900123');
    await user.type(
      screen.getByLabelText('Where should we bring your shopping?'),
      '1 High Street, Gillingham ME7 1AA',
    );
    await user.click(screen.getByRole('button', { name: 'Create my account' }));
    await waitFor(() =>
      expect(sent.find((one) => one.path === '/shoppers')?.body).toMatchObject({
        referralNotice: true,
      }),
    );
  });

  it('is in the terms and the privacy page only while it is on', async () => {
    stub({});
    const terms = at('/terms');
    expect(await screen.findByRole('heading', { name: 'Referral earnings' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'We pay once a month, when you have earned £10 or more. A bank transfer fee of up to 20p may be taken from your payment. We always show you the fee first.',
      ),
    ).toBeInTheDocument();
    terms.unmount();
    const privacy = at('/privacy');
    expect(await screen.findByText(/They see your\s+first name and how much/)).toBeInTheDocument();
    privacy.unmount();
    earnings.enabled = false;
    at('/terms');
    expect(await screen.findByRole('heading', { name: 'Our terms' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Referral earnings' })).toBeNull();
  });
});

describe('the founder paying', () => {
  const list = (changes: Partial<StaffReferralPayments> = {}): StaffReferralPayments => ({
    enabled: true,
    mayPay: true,
    feeMaximumPence: 20,
    payments: [
      {
        id: 'p1',
        name: 'Ada Okoro',
        monthWords: 'February 2027',
        amountPence: 1499,
        feePence: 0,
        method: 'bank',
        masked: 'ending 321',
        status: 'approved',
      },
    ],
    ...changes,
  });
  const panel = () =>
    render(
      <main>
        <h2>Referrals</h2>
        <ReferralPayments staffKey="k" onNews={() => undefined} />
      </main>,
    );

  it('shows the details only when asked, never to Ozi, and what to send after the fee', async () => {
    const sent = stub({
      'GET /staff/referral-payments': list(),
      'GET /staff/referral-payments/p1/bank': {
        bank: {
          accountName: 'Ada Okoro',
          sortCode: '12-34-56',
          accountNumber: '87654321',
          amountPence: 1499,
        },
      },
      'POST /staff/referral-payments/p1/paid': { message: 'Marked paid.' },
    });
    const user = userEvent.setup({ delay: null });
    panel();
    await user.click(
      await screen.findByRole('button', { name: 'Show bank details to pay Ada Okoro' }),
    );
    expect(await screen.findByText('Account number: 87654321')).toBeInTheDocument();
    expect(JSON.stringify(screenSnapshot())).not.toMatch(/87654321|12-34-56/);
    const fee = screen.getByLabelText('Bank fee in pence, from 0 to 20');
    await user.clear(fee);
    await user.type(fee, '21');
    expect(screen.getByRole('button', { name: /mark paid/ })).toBeDisabled();
    await user.clear(fee);
    await user.type(fee, '20');
    expect(screen.getByText(/Send £14.79/)).toBeInTheDocument();
    await noViolations();
    await user.click(screen.getByRole('button', { name: /mark paid/ }));
    await waitFor(() =>
      expect(sent.find((one) => one.path.endsWith('/paid'))?.body).toEqual({ feePence: 20 }),
    );
  });

  it('gives other staff nothing to press, and is not there while off with nothing owed', async () => {
    stub({ 'GET /staff/referral-payments': list({ mayPay: false }) });
    const first = panel();
    expect(await screen.findByText('Ada Okoro')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    first.unmount();
    const sent = stub({ 'GET /staff/referral-payments': list({ enabled: false, payments: [] }) });
    panel();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(screen.queryByText('Referral payments')).toBeNull();
  });
});
