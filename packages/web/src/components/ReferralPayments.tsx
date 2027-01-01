import { smallMoneyWords } from '@aldilivery/core';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { storeConfig } from '../config';
import {
  decideReferralPayment,
  fetchReferralBank,
  fetchReferralPayments,
  markReferralPaymentPaid,
  sendReferralPaymentVoucher,
  type StaffReferralBank,
  type StaffReferralPayments,
} from '../lib/api';
import { money } from '../lib/money';

/**
 * Referral payments on the staff Referrals page (Anthony, 1 January 2027, ruling 108). Staff see
 * who is owed what; only the founder, signed in as himself, approves, sees the bank details of an
 * approved payment, and marks it paid once he has sent it from the bank himself. Nothing here
 * moves money. Shown only while the scheme is on, or while there is anything to see from it.
 */

const FIELD = 'w-full min-h-control rounded-2xl border-2 border-paper bg-paper text-ink p-3';
type Payment = StaffReferralPayments['payments'][number];

const STATUS: Record<Payment['status'], string> = {
  waiting_approval: 'Waiting for approval',
  approved: 'Approved, to pay',
  paid: 'Paid',
  refused: 'Not paid this month',
};

export function ReferralPayments({
  staffKey,
  onNews,
}: {
  staffKey: string;
  onNews: (news: string) => void;
}): JSX.Element | null {
  const [data, setData] = useState<StaffReferralPayments | null>(null);
  const [bank, setBank] = useState<{ id: string; details: StaffReferralBank } | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    fetchReferralPayments(staffKey)
      .then(setData)
      .catch(() => undefined);
  }, [staffKey]);
  useEffect(load, [load]);

  async function run(work: () => Promise<{ message: string } | void>): Promise<void> {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      const done = await work();
      if (done) {
        setBank(null);
        onNews(done.message);
        load();
      }
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : 'That did not work.');
    } finally {
      setBusy(false);
    }
  }

  if (!data || !Array.isArray(data.payments)) return null;
  if (!data.enabled && data.payments.length === 0) return null;
  const open = data.payments.filter((row) => row.status === 'waiting_approval');
  const toPay = data.payments.filter((row) => row.status === 'approved');
  const done = data.payments.filter((row) => row.status === 'paid' || row.status === 'refused');

  const words = (row: Payment): string =>
    `${row.monthWords}: ${money(row.amountPence)}, ${
      row.method === 'bank'
        ? `by bank transfer${row.masked ? ` to the account ${row.masked}` : ''}`
        : row.method === 'voucher'
          ? 'by voucher'
          : 'but they have taken away how they want to be paid'
    }. ${STATUS[row.status]}.`;

  const refuse = (row: Payment): JSX.Element => (
    <button
      type="button"
      disabled={busy}
      onClick={() => void run(() => decideReferralPayment(staffKey, row.id, 'refuse'))}
      className="control border-paper bg-paper/10 text-paper disabled:opacity-70"
    >
      Do not pay
      <span className="visually-hidden"> {row.name} this month</span>
    </button>
  );

  return (
    <section aria-labelledby="referral-payments-heading" className="space-y-3">
      <h3 id="referral-payments-heading" className="text-lead font-bold m-0">
        Referral payments
      </h3>
      <p className="m-0 extra">
        What people have earned from their friends&rsquo; orders, put up once a month. Only the
        founder approves and pays. Send each one from the bank yourself, then mark it paid.
      </p>
      {problem !== '' && (
        <p role="alert" className="m-0 border-2 border-paper bg-paper text-ink p-4 rounded-2xl">
          {problem}
        </p>
      )}
      {open.length + toPay.length === 0 && <p className="m-0">Nothing is waiting to be paid.</p>}
      <ul className="list-none m-0 p-0 space-y-4">
        {open.map((row) => (
          <li key={row.id} className="border-2 border-paper rounded-2xl p-4 space-y-2">
            <h4 className="text-lead font-bold m-0">{row.name}</h4>
            <p className="m-0">{words(row)}</p>
            {data.mayPay && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run(() => decideReferralPayment(staffKey, row.id, 'approve'))}
                  className="control bg-highlight text-on-accent disabled:opacity-70"
                >
                  Approve
                  <span className="visually-hidden"> {row.name}&rsquo;s payment</span>
                </button>
                {refuse(row)}
              </div>
            )}
          </li>
        ))}
        {toPay.map((row) => (
          <li key={row.id} className="border-2 border-paper rounded-2xl p-4 space-y-3">
            <h4 className="text-lead font-bold m-0">{row.name}</h4>
            <p className="m-0">{words(row)}</p>
            {data.mayPay && row.method === 'bank' && bank?.id !== row.id && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const found = await fetchReferralBank(staffKey, row.id);
                    setBank({ id: row.id, details: found.bank });
                  })
                }
                className="control bg-highlight text-on-accent disabled:opacity-70"
              >
                Show bank details to pay
                <span className="visually-hidden"> {row.name}</span>
              </button>
            )}
            {data.mayPay && row.method === 'bank' && bank?.id === row.id && (
              <PayByBank
                row={row}
                bank={bank.details}
                feeMaximumPence={data.feeMaximumPence}
                busy={busy}
                onPaid={(fee) => void run(() => markReferralPaymentPaid(staffKey, row.id, fee))}
              />
            )}
            {data.mayPay && row.method === 'voucher' && (
              <PayByVoucher
                row={row}
                busy={busy}
                onSend={(code) =>
                  void run(() => sendReferralPaymentVoucher(staffKey, row.id, code))
                }
              />
            )}
            {data.mayPay && refuse(row)}
          </li>
        ))}
      </ul>
      {done.length > 0 && (
        <details>
          <summary className="font-bold">Earlier payments</summary>
          <ul className="m-0 ps-6 space-y-1">
            {done.map((row) => (
              <li key={row.id}>
                {row.name}. {words(row)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** Kept out of the picture of the page that goes to Ozi (lib/screen.ts): `data-private`. */
function PayByBank({
  row,
  bank,
  feeMaximumPence,
  busy,
  onPaid,
}: {
  row: Payment;
  bank: StaffReferralBank;
  feeMaximumPence: number;
  busy: boolean;
  onPaid: (feePence: number) => void;
}): JSX.Element {
  const most = smallMoneyWords(feeMaximumPence, storeConfig.store.currencySymbol);
  const [fee, setFee] = useState('0');
  const pence = /^\d{1,3}$/.test(fee.trim()) ? Number(fee.trim()) : NaN;
  const right = pence >= 0 && pence <= feeMaximumPence;
  const id = `fee-${row.id}`;
  return (
    <form
      className="space-y-3"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (right) onPaid(pence);
      }}
    >
      <ul data-private className="m-0 ps-6 space-y-1">
        <li>Name on the account: {bank.accountName}</li>
        <li>Sort code: {bank.sortCode}</li>
        <li>Account number: {bank.accountNumber}</li>
      </ul>
      <div className="space-y-2">
        <label htmlFor={id} className="block font-bold">
          Bank fee in pence, from 0 to {feeMaximumPence}
        </label>
        <input
          id={id}
          inputMode="numeric"
          value={fee}
          onChange={(event) => setFee(event.target.value)}
          aria-describedby={`${id}-words`}
          className={FIELD}
        />
      </div>
      <p id={`${id}-words`} role="status" className="m-0 font-bold">
        {right
          ? `Send ${money(row.amountPence - pence)}. The fee comes out of their ${money(row.amountPence)}.`
          : `The fee can be from 0p to ${most}, because that is what people are told.`}
      </p>
      <button
        type="submit"
        disabled={busy || !right}
        className="control bg-highlight text-on-accent disabled:opacity-70"
      >
        I have sent it: mark paid
        <span className="visually-hidden"> for {row.name}</span>
      </button>
    </form>
  );
}

function PayByVoucher({
  row,
  busy,
  onSend,
}: {
  row: Payment;
  busy: boolean;
  onSend: (code: string) => void;
}): JSX.Element {
  const [code, setCode] = useState('');
  const id = `payment-code-${row.id}`;
  return (
    <form
      className="space-y-2"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (code.trim() !== '') onSend(code.trim());
      }}
    >
      <label htmlFor={id} className="block font-bold">
        The code of the {money(row.amountPence)} voucher for {row.name}
      </label>
      <input
        id={id}
        value={code}
        autoComplete="off"
        onChange={(event) => setCode(event.target.value)}
        className={FIELD}
      />
      <button
        type="submit"
        disabled={busy || code.trim() === ''}
        className="control bg-highlight text-on-accent disabled:opacity-70"
      >
        Send the voucher
      </button>
    </form>
  );
}
