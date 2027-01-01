# Customer referral earnings (ruling 108)

Approved by Anthony by voice on 1 January 2027: "Yes, I agreed to the 10 pence, 15 pence", paid in
cash to people's own banks, a voucher only if they choose it, any bank fee out of their payment,
and nothing paid without his approval.

**It is switched off.** While `referrals.earnings.enabled` in `config/store.json` is `false`, nobody
earns, nobody is shown or told anything new, no bank details are taken, and the voucher levels work
as before.

## What people earn

| What                                                  | Now              | Setting, under `referrals.earnings` |
| ----------------------------------------------------- | ---------------- | ----------------------------------- |
| Each order a friend has delivered                     | 10p for 6 months | `levels`, first line                |
| The same, once 10 friends have had an order           | 15p, 12 months   | `levels`, second line               |
| Wait after delivery, for refunds                      | 30 days          | `holdDays`                          |
| Smallest payment; less carries over                   | £10              | `payoutMinimumPence`                |
| The most a bank transfer fee can take off one payment | 20p              | `bankFeeMaximumPence`               |

- Everybody with a referral link earns: a Shopper, a Runner, a partner and an organisation. Only
  from **Shoppers** who joined through the link. It is separate from Ambassador money.
- The months run from the day each friend joined. The level is read when an order is delivered, so
  the tenth friend's first order already earns 15p, and every friend then earns for 12 months.
- One earning for a whole order, even if it was split between Runners.
- A refund makes it smaller, or nothing. After the wait, a refund is taken off later earnings. A
  card chargeback leaves it worth nothing. These are the Ambassador rules, using the same sums.
- Nothing for a cancelled order, a demo account or order, a closed account, or yourself. One
  referrer for each person, as before.
- No new voucher level is reached while it is on. One already reached is kept.

## Being honest with the friend

Until now we promised that nobody is shown to whoever referred them. So the sign-up page, and Ozi
when somebody signs up by voice after following a link, now say first that the person who invited
them will see their first name and what they have earned from them. The server keeps when they were
told (`Referral.earningsNoticeAt`).

**Nothing is earned from anybody who was not told**, and they are never named. They still count
towards the ten friends. The privacy page and the terms say all this while the scheme is on.

The page at `/referrals` shows first names and amounts only: no order, date, number of orders or
place. A shared message begins with "Ad:", because the person earns from the link.

## Being paid

1. The person chooses a bank transfer or a voucher on their page and ticks the terms.
2. At the start of each month the hourly check puts up everybody who had £10 or more ready before
   the month began.
3. Ozi's desk tells the founder how many people and how much. Only he can say yes or no.
4. On the staff Referrals page he opens the bank details of each approved payment, sends it from
   the bank himself, types the fee it really cost (0 to 20p), and marks it paid. For a voucher he
   pastes the code and it goes to the person's inbox, with no fee.

The app never moves this money. A payment that a later refund no longer covers cannot be paid.

## Bank details

Encrypted (AES-256-GCM) before they are kept, with a key that is only in the server's settings:
`REFERRAL_BANK_KEY`. Each is tied to its account. Everybody, the person included, sees only
"ending 678", except the founder while he pays an approved payment, and each time he looks is
written in the audit log. They are never in a log, never in the picture of the page that goes to
Ozi, and are deleted with the account. Without the key they are refused in plain words and the
voucher still works.

The database and the key are both on our server company's systems. The encryption protects a copied
database. It does not hide the details from somebody who controls the running server itself.

## Before switching it on

1. Set `REFERRAL_BANK_KEY`, made with `openssl rand -base64 32`, and keep a copy somewhere safe.
   If it is lost or changed, everybody must type their details again.
2. Settle the questions below.
3. Change `enabled` to `true` and release. One change switches on the server, the website and Ozi.

## For a solicitor or Anthony to settle

These are flagged, not decided.

- **Data protection.** The privacy page gives "legitimate interest" as the reason for showing a
  friend's first name. That needs a short written assessment. A friend may object, and there is no
  button for that yet.
- **Organisations.** A care home or charity would earn from the people it supports and see their
  first names. That may be a conflict of interest for them. It can be left out if Anthony wishes.
- **Closing an account.** The bank details go at once, so money not yet paid can no longer be sent.
  The terms do not yet say what happens to it.
- **Switching it off later.** Payments already put up can still be finished. Money not yet put up
  would stay recorded but unpaid.
- **Tax.** The terms only say that people look after their own tax. We give no tax advice.
- **Electronic money.** Earnings are a debt we owe, never money paid in, and cannot be spent or
  passed on in the app. We believe that keeps it outside the FCA's e-money rules
  (<https://handbook.fca.org.uk/handbook/perg3a/perg3as3>). This is not legal advice.
- **Adverts.** The share button adds "Ad:", and the terms ask people to add it to their own words
  (<https://www.asa.org.uk/advice-online/affiliate-marketing.html>).

## Where it is

`packages/core/src/referral-earnings.ts` (sums and words),
`packages/api/src/services/referral-earnings.ts`, `packages/api/src/lib/seal.ts`, the routes in
`packages/api/src/routes/referrals.ts`, migration `20270101120000_customer_referral_earnings` (new
tables and one optional column), `packages/web/src/pages/ReferralEarnings.tsx` and
`packages/web/src/components/ReferralPayments.tsx`. Answers Ozi gives only while it is on are beside
the usual ones in the phrase files, as `repliesWhenEarning`; in `docs/ozi-knowledge.md` they are
between `{{on:…}}` and `{{end}}`.

Proved in `packages/core/test/referral-earnings.test.ts`,
`packages/api/test/referral-earnings.test.ts` and `packages/web/test/referral-earnings.test.tsx`.
