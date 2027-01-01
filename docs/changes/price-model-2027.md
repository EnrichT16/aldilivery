# The price model and the Ambassador plan of 1 January 2027 (ruling 107)

Approved by Anthony by voice on 1 January 2027, after hearing the whole model read to him, with
two instructions: it must be easy to change later, and paying Ambassadors must be automatic, with
only his yes needed. Every figure below is in `config/store.json`. Changing a price means changing
one number there; the screens, Ozi, the telephone, the terms and the sums all follow it.

## What a Shopper pays

| What                               | Price                                    | Setting                             |
| ---------------------------------- | ---------------------------------------- | ----------------------------------- |
| Takeaway from a partner restaurant | the price shown, plus £3.99              | `restaurants.partnerFeePence`       |
| The same, on any monthly plan      | the price shown, plus £2.99              | `restaurants.partnerMemberFeePence` |
| Takeaway from any other restaurant | the price shown, plus £6.99              | `restaurants.feePence`              |
| Groceries and shops, up to £60     | £6.99 delivery                           | `fees.delivery.bands`               |
| Groceries and shops, over £60      | £9.99 delivery                           | `fees.delivery.bands`               |
| Smallest takeaway                  | £12 of dishes                            | `restaurants.minimumOrderPence`     |
| Smallest grocery or shop order     | £20 at the prices shown, before delivery | `fees.minimumOrderPence`            |
| Membership                         | £4.99 a month                            | `extras.membershipPence`            |

There is no service fee, no surge pricing and no small order fee. The item charge (50p, and 50p
more for every whole £6) stays inside the price of every grocery and shop product. A restaurant's
dishes no longer carry it. A partner restaurant is one whose agreed discount for us is at least
`restaurants.preferredDiscountPercent` (20%).

Members pay £5.49 on groceries up to £60, for six orders a calendar month, and then up to £1.50
extra, which brings them to the pay-as-you-go price and never above it. Over £60 everybody on
Membership or paying as they go pays £9.99. Ozi Plus (£15) and Family and Carer (£20) keep their
prices: their delivery is £5.49 up to £60 and £8.99 over, with eight orders a month on Plus and
six for each person on Family and Carer.

A regular order set up before today that is under £20 is never stopped. New ones are checked.

## What the Runner is paid

Unchanged: £5 a delivery, and £7 from £120 delivered whole.

## What this leaves, after the Runner and card costs of 1.5% plus 20p

- A £20 takeaway from a partner at 20%: £2.43; £2.23 after an Ambassador's 5%; £2.15 at 7%.
- The smallest member takeaway, £12 from a partner: £2.99 and £2.40 of discount, less £5 and 43p
  of card costs, a loss of 4p. The configuration refuses a fee that does not cover the Runner
  together with the discount; card costs come on top of that.
- £30 of groceries, 15 things: £8.62, of which £7.50 is the item charges.
- A takeaway of £120 or more from a restaurant with no deal loses money: the Runner's £7 is more
  than the £6.99, and card costs are about £2.

Phone and voice costs, refunds, insurance and VAT are not in these sums.

## Ambassadors

- **Restaurants:** 5% of what the restaurant gives us (its discount, and any mark-up), for six
  months from each approval. From the tenth business an Ambassador has brought in, 7% for twelve
  months, on all of them (`ambassador.levels`). Any kind of confirmed, approved business counts
  towards the ten; branches of one business count once.
- **Shops:** still 1%, for the same number of months.
- **A bonus for each restaurant:** £5 after its first 5 paid orders, and £15 more after 20
  (`ambassador.restaurantBonuses`). It replaces the £10 first-business bonus.
- **The earlier terms:** a business approved before the Ambassador agreed to these terms keeps its
  twelve months. What was already earned never changes.
- The terms are version 2027-01-01, so every Ambassador is asked to agree again before a payment.

To change the rate, change `ratePercent` in `ambassador.levels`. That one number is what the sums,
the terms, the dashboard and Ozi all read. Two checks protect it: a later level may not pay less
than the one before, and `maxIndividualRatePercent` must be at least the highest level. The base
shares (`restaurantMarkupShare` and `restaurantDiscountShare`, 2%) are the measure every kept
multiplier is worked from, and are not the rate: leave them alone, or past earnings are misread.

## Paying them

1. The Ambassador's link, or the business's own code, ties the business to them. This existed.
2. Every order works out their share by itself, held for 30 days in case of a refund. This existed.
3. Once £10 is ready and their bank details are set up with Stripe, the hourly sweep puts the
   payment up, at most once a week for each Ambassador (`automaticPaymentEveryDays`). New.
4. It waits on Ozi's desk for the founder, who can say yes or no by voice, by phone or in the
   panel. Nothing is sent without his yes, and nobody else can give it: not the staff key, nor an
   operations manager (`assertMayPayAmbassadors`). New.
5. His yes sends it through Stripe to their bank, and their dashboard says so. His no sends
   nothing, and the money stays theirs.

## Not in this change

Paying people for bringing in customers was discussed and its figures are not approved. The
referral vouchers in `referrals` are as they were.
