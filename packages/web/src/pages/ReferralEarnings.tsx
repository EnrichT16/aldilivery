import {
  referralPayWords,
  referralShareWords,
  referralLevelsWords,
  smallMoneyWords,
} from '@aldilivery/core';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { storeConfig } from '../config';
import { ambassadorAs } from '../lib/ambassador';
import {
  fetchReferralEarnings,
  removeReferralPayMethod,
  setReferralPayMethod,
  type ReferralAs,
  type ReferralEarningsView,
} from '../lib/api';
import { money } from '../lib/money';
import { shareLink } from '../lib/referral';

/**
 * Referral earnings at /referrals (Anthony, 1 January 2027, ruling 108), for everybody with a
 * referral link: their code and link, each friend by first name only with what that friend has
 * earned them, the totals, how close the next level is, and how they are paid. Never what a friend
 * ordered, when, or where they live. While the scheme is off the page only says so.
 */

const FIELD = 'w-full min-h-control rounded-2xl border-2 border-paper bg-paper text-ink p-3';
const settings = () => storeConfig.referrals.earnings;
const symbol = () => storeConfig.store.currencySymbol;

export function ReferralEarnings(): JSX.Element {
  const [params] = useSearchParams();
  const as = ambassadorAs(params.get('as'));
  const [data, setData] = useState<ReferralEarningsView | null>(null);
  const [closed, setClosed] = useState(false);
  const [problem, setProblem] = useState('');
  const [news, setNews] = useState('');

  const load = useCallback(() => {
    if (!as) return;
    fetchReferralEarnings(as)
      .then(({ earnings }) => {
        setData(earnings);
        setClosed(earnings === null);
      })
      .catch((failure: unknown) =>
        setProblem(failure instanceof Error ? failure.message : 'We could not load it.'),
      );
  }, [as]);
  useEffect(load, [load]);

  return (
    <div className="space-y-8 max-w-2xl">
      <h1 className="text-display font-bold m-0">Referral earnings</h1>
      <p role="status" className="m-0 font-bold">
        {news}
      </p>
      {problem !== '' && (
        <p role="alert" className="m-0 border-2 border-paper bg-paper text-ink p-4 rounded-2xl">
          {problem}
        </p>
      )}
      {!as && (
        <>
          <p className="m-0">Please sign in first.</p>
          <Link to="/sign-in?next=/referrals" className="control bg-highlight text-on-accent">
            Sign in
          </Link>
        </>
      )}
      {closed && <p className="m-0">Referral earnings are not open yet.</p>}
      {as && data && <Earnings as={as} data={data} onNews={setNews} onChanged={load} />}
    </div>
  );
}

function Earnings({
  as,
  data,
  onNews,
  onChanged,
}: {
  as: ReferralAs;
  data: ReferralEarningsView;
  onNews: (words: string) => void;
  onChanged: () => void;
}): JSX.Element {
  const nextAt = data.nextLevelAt;
  return (
    <>
      <section aria-labelledby="earned-heading" className="space-y-3">
        <h2 id="earned-heading" className="text-lead font-bold m-0">
          What you have earned
        </h2>
        <ul className="m-0 ps-6 space-y-1">
          <li>In all: {money(data.earnedPence)}</li>
          <li>
            Waiting: {money(data.pendingPence)}. Each amount waits {data.holdDays} days, in case of
            a refund.
          </li>
          <li>Ready to be paid: {money(data.availablePence)}</li>
          <li>Paid to you: {money(data.paidPence)}</li>
        </ul>
      </section>

      <section aria-labelledby="level-heading" className="space-y-3">
        <h2 id="level-heading" className="text-lead font-bold m-0">
          Your level
        </h2>
        <p className="m-0">{data.levelWords}</p>
        {nextAt !== null && (
          <progress
            className="w-full"
            max={nextAt}
            value={Math.min(data.orderingFriends, nextAt)}
            aria-label="Friends who have had an order, towards the next level"
            aria-valuetext={`${data.orderingFriends} of ${nextAt} friends`}
          />
        )}
      </section>

      <section aria-labelledby="link-heading" className="space-y-3">
        <h2 id="link-heading" className="text-lead font-bold m-0">
          Your link and code
        </h2>
        <p className="m-0 break-all">Your link: {data.link}</p>
        <p className="m-0 break-all">Your code: {data.code}</p>
        <button
          type="button"
          onClick={() => {
            void shareLink(
              data.link,
              referralShareWords(storeConfig.productName, data.link),
              onNews,
            );
          }}
          className="control bg-highlight text-on-accent"
        >
          Share my referral link
        </button>
        <p className="m-0 extra">
          Our message starts with &ldquo;Ad:&rdquo; because you earn from the link. If you write
          your own message, please start it with &ldquo;Ad:&rdquo; too.
        </p>
      </section>

      <section aria-labelledby="friends-heading" className="space-y-3">
        <h2 id="friends-heading" className="text-lead font-bold m-0">
          Your friends
        </h2>
        {data.friends.length === 0 ? (
          <p className="m-0">Nobody to show yet. Share your link to start.</p>
        ) : (
          <ul className="m-0 ps-6 space-y-1">
            {data.friends.map((friend, index) => (
              <li key={`${friend.name}-${index}`}>
                {friend.name}: {money(friend.earnedPence)} earned
              </li>
            ))}
          </ul>
        )}
        {data.others > 0 && (
          <p className="m-0">
            {data.others === 1 ? '1 other has' : `${data.others} others have`} joined through your
            link. We only count them: they are Runners, shops or organisations, or they joined
            before referral earnings began.
          </p>
        )}
        <p className="m-0 extra">
          We show a first name and what they earned you. We never show what anybody ordered, when,
          or where they live.
        </p>
      </section>

      <PayMethod as={as} data={data} onNews={onNews} onChanged={onChanged} />

      {data.payments.length > 0 && (
        <section aria-labelledby="payments-heading" className="space-y-3">
          <h2 id="payments-heading" className="text-lead font-bold m-0">
            Your payments
          </h2>
          <ul className="m-0 ps-6 space-y-1">
            {data.payments.map((payment) => (
              <li key={payment.id}>{payment.words}</li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function PayMethod({
  as,
  data,
  onNews,
  onChanged,
}: {
  as: ReferralAs;
  data: ReferralEarningsView;
  onNews: (words: string) => void;
  onChanged: () => void;
}): JSX.Element {
  const [method, setMethod] = useState<'bank' | 'voucher' | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const fee = smallMoneyWords(data.feeMaximumPence, symbol());

  async function run(work: () => Promise<{ message: string }>): Promise<void> {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      const done = await work();
      setMethod(null);
      onNews(done.message);
      onChanged();
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : 'That did not work.');
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const given = (name: string): string => String(form.get(name) ?? '').trim();
    if (form.get('termsAgreed') !== 'on') {
      setProblem('Please tick to agree to how referral earnings are paid.');
      return;
    }
    void run(() =>
      setReferralPayMethod(
        as,
        method === 'bank'
          ? {
              method: 'bank',
              termsAgreed: true,
              accountName: given('accountName'),
              sortCode: given('sortCode'),
              accountNumber: given('accountNumber'),
            }
          : { method: 'voucher', termsAgreed: true },
      ),
    );
  }

  return (
    <section aria-labelledby="pay-heading" className="space-y-3">
      <h2 id="pay-heading" className="text-lead font-bold m-0">
        How you are paid
      </h2>
      <p className="m-0">{data.payWords}</p>
      <p className="m-0">
        {data.payMethod
          ? data.payMethod.method === 'bank'
            ? `You have chosen a bank transfer, to the account ${data.payMethod.masked ?? ''}.`
            : 'You have chosen a shopping voucher.'
          : 'You have not chosen yet. Please choose one, so we can pay you.'}
      </p>
      {data.availablePence >= data.minimumPence && data.payMethod?.method !== 'voucher' && (
        <p className="m-0">
          If {money(data.availablePence)} were sent to your bank now, the fee would be up to {fee},
          so you would get at least {money(data.availablePence - data.feeMaximumPence)}.
        </p>
      )}
      {problem !== '' && (
        <p role="alert" className="m-0 border-2 border-paper bg-paper text-ink p-4 rounded-2xl">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {data.bankAvailable && (
          <button
            type="button"
            aria-expanded={method === 'bank'}
            onClick={() => setMethod(method === 'bank' ? null : 'bank')}
            className="control border-paper bg-paper/10 text-paper"
          >
            Pay me by bank transfer
          </button>
        )}
        <button
          type="button"
          aria-expanded={method === 'voucher'}
          onClick={() => setMethod(method === 'voucher' ? null : 'voucher')}
          className="control border-paper bg-paper/10 text-paper"
        >
          Send me a shopping voucher
        </button>
        {data.payMethod && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => removeReferralPayMethod(as))}
            className="control border-paper bg-paper/10 text-paper disabled:opacity-70"
          >
            Delete how I am paid
          </button>
        )}
      </div>
      {!data.bankAvailable && (
        <p className="m-0">We cannot take bank details just now. You can choose the voucher.</p>
      )}
      {method && (
        <form onSubmit={save} noValidate autoComplete="off" className="space-y-4">
          {method === 'bank' && (
            <>
              <p className="m-0">
                Please type these yourself. We lock them away, and nobody can read them but the
                founder, when he pays you. {storeConfig.assistantName} never asks for them.
              </p>
              <div className="space-y-2">
                <label htmlFor="accountName" className="block font-bold">
                  Name on the account
                </label>
                <input id="accountName" name="accountName" maxLength={80} className={FIELD} />
              </div>
              <div className="space-y-2">
                <label htmlFor="sortCode" className="block font-bold">
                  Sort code, 6 numbers
                </label>
                <input
                  id="sortCode"
                  name="sortCode"
                  inputMode="numeric"
                  maxLength={12}
                  className={FIELD}
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="accountNumber" className="block font-bold">
                  Account number, 8 numbers
                </label>
                <input
                  id="accountNumber"
                  name="accountNumber"
                  inputMode="numeric"
                  maxLength={12}
                  className={FIELD}
                />
              </div>
            </>
          )}
          <div className="flex items-start gap-3">
            <input
              id="termsAgreed"
              name="termsAgreed"
              type="checkbox"
              className="min-h-6 min-w-6 mt-1"
            />
            <label htmlFor="termsAgreed">
              I agree to how referral earnings are paid, in{' '}
              <Link to="/terms#referral-earnings">our terms</Link>.
            </label>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="control bg-highlight text-on-accent disabled:opacity-70"
          >
            {method === 'bank' ? 'Save my bank details' : 'Choose the voucher'}
          </button>
        </form>
      )}
    </section>
  );
}

/** The part of our terms about referral earnings: shown only while the scheme is on. */
export function ReferralEarningsTerms(): JSX.Element | null {
  if (!settings().enabled) return null;
  return (
    <section aria-labelledby="referral-earnings" className="space-y-3">
      <h2 id="referral-earnings" className="text-lead font-bold">
        Referral earnings
      </h2>
      <p className="m-0">
        Everybody with an account has a referral link. When a Shopper joins through yours, you earn{' '}
        {referralLevelsWords(settings(), symbol())}. Each person has only one referrer.
      </p>
      <p className="m-0">
        Each amount waits {settings().holdDays} days after the delivery. If the order is cancelled
        or refunded, or the payment is taken back by the Shopper&rsquo;s bank, you earn nothing from
        it, or less if only part is refunded. If that happens after the wait, it is taken off your
        next earnings. You cannot refer yourself.
      </p>
      <p className="m-0">{referralPayWords(settings(), symbol())}</p>
      <p className="m-0">
        You choose a bank transfer or a shopping voucher. Smaller amounts carry over to the next
        month. A person approves every payment.
      </p>
      <p className="m-0">
        If you share your link in public, such as on social media, say first that it is an advert,
        for example with &ldquo;Ad:&rdquo;, because you earn from it. You look after any tax on what
        you earn: GOV.UK explains the trading allowance.
      </p>
    </section>
  );
}
