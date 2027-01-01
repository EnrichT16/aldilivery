/**
 * Ozi Ambassadors (Anthony, 30 October 2026; rules changed the same day). Anybody, a Shopper, a
 * Runner, a shop partner or an organisation, can apply to become an Ozi Ambassador: they agree to
 * the Ambassador terms at /ambassador/terms, and the moment and the version are kept
 * (`becomeAmbassador`); then they send their documents and have a short chat with the founder,
 * and a person approves them (services/ambassador-applications.ts, the same day). Only an
 * approved Ambassador has an Ambassador link, the Toolkit and withdrawals; those who opted in
 * before applications began keep their link and earnings, as "documents needed". It lands on `/business/join` and ties the new shop partner to them (`ambassadorKind` and
 * `ambassadorId` on the shop). A shop owner cannot be the Ambassador of their own shop: the tie
 * is refused when the shop's phone or email is the Ambassador's. There is no limit on how many
 * businesses an Ambassador introduces.
 *
 * What an Ambassador earns, every figure in `ambassador` in config/store.json:
 *
 * - A share of what Ozi keeps on every order from that business (rates changed 1 January 2027,
 *   ruling 107). On a restaurant's, café's or takeaway's order: 5% of the mark-up and of the
 *   discount Ozi keeps, for six months from when it was approved; 7%, for twelve, once they have
 *   brought in ten businesses (`levels`, `ambassadorStanding`). Never the restaurant fee. On a
 *   grocery shop partner's: 1% of the item charges on its things, of any mark-up and of any
 *   discount (`groceryItemChargeShare`, `groceryMarkupShare`, `groceryDiscountShare`). Never the
 *   delivery fee. Only approved businesses with real orders earn.
 * - A one-off bonus for each restaurant: £5 after its first 5 paid orders, £15 more after 20
 *   (`restaurantBonuses`, services/ambassador-prizes.ts).
 * - Each branch (each listing) is its own venture. The branch the Ambassador introduced earns the
 *   full share; another branch of the same business that joined through the same Ambassador's
 *   link earns `branchShareFactor` (a quarter, ruled 30 October 2026; it was half) of it; a
 *   branch that joined without their link earns them nothing. Staff mark a listing "a branch of"
 *   another in the admin panel (`branchOfShopId`).
 * - A one-off 5% (`planShare`) of the business's first Partner Plus payment, once that payment is
 *   confirmed (the free month is not a payment).
 *
 * Tamper-proof money (ruled 30 October 2026):
 *
 * - Every share comes from a real recorded order, read again from the database when it is
 *   delivered (`creditAmbassadorShares`), and is worked out from the order's final state: what
 *   the Runner really bought at the till, less anything cancelled or refunded
 *   (`shareWorth`). Never from an estimate the browser sent.
 * - A share is PENDING until `holdDays` (30) after the order was delivered, and follows the order
 *   while it waits: a refund or cancel makes it smaller or nothing. Then it is AVAILABLE.
 * - A refund that comes after a share became available (a late complaint, a card chargeback) is
 *   a DEDUCTION line, taken off what is available next, never below zero.
 * - Only what is available can be paid, by staff's "Mark paid" or by a withdrawal.
 *
 * Withdrawals (ruled 30 October 2026): an Ambassador with at least £10 available asks for it to
 * go to their bank. They set up their bank details on Stripe's own form, through a Stripe account
 * of their own made as the Runners' are (routes/payouts.ts), so the details never pass through
 * the service; a Runner who is an Ambassador uses the payout account they already have. The money
 * goes, once the founder has approved it (`ownerApprovesEveryPayment`, ruling 107; the hourly
 * sweep puts up what is ready by itself), by a Stripe transfer to that account, and Stripe pays
 * it into their bank. With that setting off, only a withdrawal that would take this calendar
 * month's over `reviewAbovePence` (£500), or from somebody staff have flagged, waits for a yes.
 *
 * When an Ambassador's earnings in a calendar month pass `reviewAbovePence` (£500), the owner is
 * told once that month on Ozi's desk, to check before paying. The Ambassador sees their
 * businesses (name, and whether approved), what is pending, available and paid, and any
 * deductions, never a shop's orders.
 */

import type { FastifyBaseLogger } from 'fastify';

import {
  addMonths,
  AMBASSADOR_TERMS_VERSION,
  ambassadorApproved,
  ambassadorLinkWorks,
  TERMS_CHANGED_WORDS,
  termsChanged,
  ambassadorAvailableAt,
  ambassadorEarningAfterRefunds,
  ambassadorNeedsReview,
  ambassadorPayable,
  ambassadorPlanSharePence,
  ambassadorLevelFor,
  ambassadorShareEnds,
  ambassadorOrderSharePence,
  counterPricePence,
  formatPence,
  itemChargePence,
  individualRateMultiplier,
  individualRatePercent,
  isRestaurantKind,
  standardRatePercent,
  type AmbassadorBase,
  type AmbassadorLevel,
  longDate,
  rewardWords,
  withinAmbassadorMonths,
} from '@aldilivery/core';

import type { AppContext } from '../app.js';
import type {
  AmbassadorAgreement,
  AmbassadorEntry,
  AmbassadorWithdrawal,
  Order,
  PartnerShop,
  ReferralKind,
} from '../domain.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../errors.js';
import {
  ambassadorMayEarn,
  confirmOwnSignUp,
  FIRST_CLAIM_WORDS,
  raiseHeldShare,
  selfDealingReason,
} from './ambassador-protection.js';
import { settleRestaurantBonuses } from './ambassador-prizes.js';
import { askOwner } from './owner-desk.js';
import {
  findAccount,
  KIND_WORDS,
  resolveVia,
  samePerson,
  shopAsAccount,
  type ReferralAccount,
  type ReferralContext,
} from './referrals.js';

type MoneyContext = Pick<AppContext, 'repository' | 'config' | 'now'> &
  Partial<Pick<AppContext, 'payments'>>;

/** The kind:code in an Ambassador's link, the same codes as their referral link. */
export function ambassadorLink(origin: string, account: Pick<ReferralAccount, 'kind' | 'code'>) {
  return `${origin}/business/join?ambassador=${account.kind}-${encodeURIComponent(account.code)}`;
}

/**
 * Whether this would-be Ambassador is the shop's own owner: the same shop, phone number or email.
 */
export function ownBusiness(
  ambassador: Pick<ReferralAccount, 'kind' | 'id' | 'phones' | 'emails'>,
  shop: PartnerShop,
): boolean {
  return samePerson(ambassador, shopAsAccount(shop));
}

/** Whether this person has chosen to become an Ambassador, and when they agreed. */
export async function ambassadorAgreement(
  ctx: Pick<AppContext, 'repository'>,
  kind: ReferralKind,
  id: string,
): Promise<AmbassadorAgreement | null> {
  return ctx.repository.ambassadors.findAgreement(kind, id);
}

/**
 * They choose to become an Ozi Ambassador, agreeing to the Ambassador terms of this version:
 * the moment and the version are kept. Agreeing again to the same version changes nothing; an
 * Ambassador who agreed to an older version and agrees to the new one has the new version and
 * the moment kept (30 October 2026).
 *
 * Since applications began (Anthony, 30 October 2026) agreeing is the first step of applying: a
 * new agreement is "applied", and nothing more until the documents, the chat and a person's
 * "Approve". Agreeing again never changes how far an application has got.
 */
export async function becomeAmbassador(
  ctx: Pick<AppContext, 'repository' | 'now'>,
  kind: ReferralKind,
  id: string,
  version: string,
): Promise<AmbassadorAgreement> {
  if (version !== AMBASSADOR_TERMS_VERSION) {
    throw new BadRequestError(
      'The Ambassador terms have changed. Please read them again, then agree.',
    );
  }
  const found = await ctx.repository.ambassadors.findAgreement(kind, id);
  // Declined or removed (Anthony, 31 October 2026): removed for fraud, never again; declined,
  // again only after the wait, and then as a new application.
  if (found && (found.status === 'declined' || found.status === 'removed')) {
    return applyAgain(ctx, found, version);
  }
  if (await barredForFraud(ctx, kind, id)) throw new ConflictError(BARRED_WORDS);
  if (found && found.termsVersion !== version) {
    return ctx.repository.ambassadors.updateAgreement(found.id, {
      termsVersion: version,
      agreedAt: ctx.now(),
    });
  }
  return ctx.repository.ambassadors.agree({
    accountKind: kind,
    accountId: id,
    agreedAt: ctx.now(),
    termsVersion: version,
  });
}

/** What somebody removed for fraud is told if they try to apply again. */
export const BARRED_WORDS =
  'You were removed as an Ozi Ambassador, so we cannot accept a new application from you.';

/** Whether a note bars this account for ever: they were removed for fraud. */
async function barredForFraud(
  ctx: Pick<AppContext, 'repository'>,
  kind: ReferralKind,
  id: string,
): Promise<boolean> {
  return (await ctx.repository.ambassadorNotes.list()).some(
    (note) => note.kind === 'fraud' && note.accountKind === kind && note.accountId === id,
  );
}

/**
 * When somebody declined may apply again: `reapplyAfterMonths` (6) after the decline, from the
 * application itself or the note kept after it, whichever is later. Null when they may now.
 */
export async function reapplyFrom(
  ctx: Pick<AppContext, 'repository' | 'now'> & Partial<Pick<AppContext, 'config'>>,
  agreement: AmbassadorAgreement,
): Promise<Date | null> {
  if (agreement.status !== 'declined') return null;
  const months = ctx.config?.ambassador.reapplyAfterMonths ?? 6;
  const declinedAt = (await ctx.repository.ambassadorNotes.list())
    .filter(
      (note) =>
        note.kind === 'declined' &&
        note.accountKind === agreement.accountKind &&
        note.accountId === agreement.accountId,
    )
    .map((note) => note.at)
    .concat(agreement.decidedAt ? [agreement.decidedAt] : [])
    .sort((a, b) => b.getTime() - a.getTime())[0];
  if (!declinedAt) return null;
  const from = addMonths(declinedAt, months);
  return from.getTime() > ctx.now().getTime() ? from : null;
}

/**
 * Applying again (Anthony, 31 October 2026). Somebody removed for fraud never may. Somebody
 * declined may once `reapplyAfterMonths` have passed since the decline, and is told the date
 * plainly before then; it is then a new application from the start, with new documents.
 */
async function applyAgain(
  ctx: Pick<AppContext, 'repository' | 'now'> & Partial<Pick<AppContext, 'config'>>,
  found: AmbassadorAgreement,
  version: string,
): Promise<AmbassadorAgreement> {
  if (
    found.status === 'removed' ||
    (await barredForFraud(ctx, found.accountKind, found.accountId))
  ) {
    throw new ConflictError(BARRED_WORDS);
  }
  const from = await reapplyFrom(ctx, found);
  if (from) {
    const when = found.decidedAt ? ` on ${longDate(found.decidedAt)}` : '';
    throw new ConflictError(
      `Your last application was not approved${when}. You can apply again from ${longDate(from)}.`,
    );
  }
  const at = ctx.now();
  // Anything of the old application still kept goes now: a new application needs new documents.
  await ctx.repository.ambassadorDocuments.eraseFor(found.accountKind, found.accountId, at);
  return ctx.repository.ambassadors.updateAgreement(found.id, {
    status: 'applied',
    agreedAt: at,
    termsVersion: version,
    idType: null,
    documentsSentAt: null,
    documentsCheckedAt: null,
    chatDoneAt: null,
    chatDoneBy: null,
    chatNotes: '',
    decidedAt: null,
    decidedBy: null,
    decisionReason: null,
    approvedAt: null,
    stoppedAt: null,
    faceCompareConsent: null,
    faceCompareConsentAt: null,
    suspendedFrom: null,
    documentsRemovedAt: null,
  });
}

/** Whether this Ambassador agreed to older terms and must agree again (30 October 2026). */
export function ambassadorTermsChanged(agreement: AmbassadorAgreement | null): boolean {
  return termsChanged(agreement?.termsVersion ?? null, AMBASSADOR_TERMS_VERSION);
}

/**
 * Ties a new shop partner to the Ambassador whose link it came by, if they have agreed to the
 * Ambassador terms. Refused, and nothing tied, for the shop's own owner. Says what happened, for
 * the welcome message.
 */
export async function tieAmbassador(
  ctx: ReferralContext,
  shop: PartnerShop,
  via: string | null | undefined,
): Promise<{ tied: boolean; words: string }> {
  if (!via) return { tied: false, words: '' };
  const ambassador = await resolveVia(ctx, via);
  if (!ambassador || ambassador.closed) return { tied: false, words: '' };
  // Only an approved Ambassador's link ties a business, or a grandfathered one's, which keeps
  // working as before (Anthony, 30 October 2026).
  const agreement = await ambassadorAgreement(ctx, ambassador.kind, ambassador.id);
  if (!agreement || !ambassadorLinkWorks(agreement.status)) {
    return { tied: false, words: '' };
  }
  if (ownBusiness(ambassador, shop)) {
    return {
      tied: false,
      words:
        ' The Ambassador introduction was not recorded: a business owner cannot be the Ambassador of their own business.',
    };
  }
  await ctx.repository.partnerShops.update(shop.id, {
    ambassadorKind: ambassador.kind,
    ambassadorId: ambassador.id,
  });
  // The business joined by itself, on its own device: that is its confirmation (31 October
  // 2026). Another Ambassador's confirmed introduction first, and this one is refused politely.
  const confirmed = await confirmOwnSignUp(ctx, shop, ambassador.kind, ambassador.id);
  if (!confirmed.confirmed) return { tied: false, words: ` ${FIRST_CLAIM_WORDS}` };
  return { tied: true, words: ` You were introduced by ${ambassador.name}, an Ozi Ambassador.` };
}

/* ------------------------------------------------------------------ earning */

/**
 * What Ozi kept on one order from each Shop Partner in it, from the order's final state, the
 * amounts an Ambassador's share is worked from (Anthony's final ruling, 30 October 2026): the
 * mark-up kept (what the Shopper paid less the shop price), the discount kept (the shop price
 * less what the Runner paid at the counter), and the item charges as the Shopper was charged
 * them. A restaurant's share is of its mark-up and discount only; a grocery shop's also of its
 * item charges (`ambassadorOrderSharePence`). Never the delivery fee or the restaurant fee.
 * Things the Runner could not get are left out. `profitPence` is what the share is of, kept on
 * the record.
 */
export async function profitByShop(
  ctx: Pick<AppContext, 'repository' | 'config'>,
  order: Order,
): Promise<Map<string, { shop: PartnerShop; profitPence: number; base: AmbassadorBase }>> {
  const { repository, config } = ctx;
  const items = order.items.filter((item) => item.substitutionOutcome !== 'unavailable');
  const catalogue = await repository.catalogue.findManyByIds(
    items.map((item) => item.catalogueItemId ?? '').filter(Boolean),
  );
  const shopOf = new Map<string, string>();
  for (const entry of catalogue) {
    if (!entry.externalRef?.startsWith('partner:')) continue;
    const product = await repository.partnerProducts.findById(entry.externalRef.slice(8));
    if (product) shopOf.set(entry.id, product.partnerShopId);
  }
  const lines = new Map<
    string,
    { shown: number; shopPrice: number; counter: number | null; charges: number }
  >();
  for (const item of items) {
    const shopId = shopOf.get(item.catalogueItemId ?? '');
    if (!shopId) continue;
    // What the Shopper paid for each, its shop price and its counter price, as kept on the
    // order; an order from before mark-ups has its shop price as what was paid.
    const line = lines.get(shopId) ?? { shown: 0, shopPrice: 0, counter: 0, charges: 0 };
    line.shown += item.estimatedPricePence * item.quantity;
    line.shopPrice += (item.shopPricePence ?? item.estimatedPricePence) * item.quantity;
    line.counter =
      line.counter === null || item.counterPricePence === null
        ? null
        : line.counter + item.counterPricePence * item.quantity;
    // A restaurant's dishes have carried no item charge since ruling 107; older orders kept theirs.
    if (!order.restaurantShopId || order.itemChargesPence > 0) {
      line.charges += itemChargePence(item.estimatedPricePence, config.fees) * item.quantity;
    }
    lines.set(shopId, line);
  }
  const result = new Map<
    string,
    { shop: PartnerShop; profitPence: number; base: AmbassadorBase }
  >();
  for (const [shopId, line] of lines) {
    const shop = await repository.partnerShops.findById(shopId);
    if (!shop) continue;
    const restaurant = isRestaurantKind(shop.kind);
    // The counter prices kept on the order; an older restaurant order has only the discount
    // agreed when it was placed.
    const counter =
      line.counter ??
      (restaurant && order.restaurantShopId === shopId
        ? counterPricePence(line.shopPrice, order.restaurantDiscountPercent)
        : line.shopPrice);
    const base: AmbassadorBase = {
      kind: restaurant ? 'restaurant' : 'grocery',
      markupPence: Math.max(0, line.shown - line.shopPrice),
      discountPence: Math.max(0, line.shopPrice - counter),
      itemChargesPence: line.charges,
    };
    const profitPence =
      base.markupPence + base.discountPence + (restaurant ? 0 : base.itemChargesPence);
    result.set(shopId, { shop, profitPence, base });
  }
  return result;
}

/** The statuses of an order that was paid and delivered: the only ones that earn anything. */
export const EARNS = new Set(['delivered', 'completed']);

/**
 * What the Shopper finally paid for the order, and what has been given back since: complaint
 * refunds and goodwill refunds. A cancelled or refunded order is given back whole.
 */
export async function paidAndRefunded(
  ctx: Pick<AppContext, 'repository'>,
  order: Order,
): Promise<{ paidPence: number; refundedPence: number }> {
  const paidPence = order.finalTotalPence ?? order.totalEstimatePence;
  if (!EARNS.has(order.status)) return { paidPence, refundedPence: paidPence };
  const problems = await ctx.repository.problems.listForOrder(order.id);
  const refundedPence =
    order.goodwillRefundedPence + problems.reduce((sum, report) => sum + report.refundPence, 0);
  return { paidPence, refundedPence };
}

/**
 * What one shop's share on one order is worth now, from the order as it finally stands: nothing
 * once it is cancelled, refunded or disputed, less for a part refund.
 */
async function shareWorth(
  ctx: MoneyContext,
  order: Order,
  shop: PartnerShop,
  base: AmbassadorBase,
  disputed: boolean,
  /** The individual rate multiplier (ruling 94): the agreement's for a new share, the share's own after. */
  multiplier = 1,
): Promise<number> {
  if (disputed) return 0;
  const share = ambassadorOrderSharePence(
    base,
    ctx.config.ambassador,
    await branchRate(ctx, shop),
    multiplier,
  );
  const { paidPence, refundedPence } = await paidAndRefunded(ctx, order);
  return ambassadorEarningAfterRefunds(share, paidPence, refundedPence);
}

/** Where an Ambassador stands: how many businesses they brought in, and the level that gives. */
export interface AmbassadorStanding {
  businesses: number;
  level: AmbassadorLevel;
  /** What they earn on restaurants: their level's rate, or an individual one if it is higher. */
  restaurantPercent: number;
  /** The multipliers kept on a new share, on a restaurant's order and on a shop's. */
  restaurantMultiplier: number;
  groceryMultiplier: number;
}

/**
 * Where an Ambassador stands now (ruling 107): every approved business that confirmed them
 * counts, each branch of one business once. Read at the moment a share is made, and the
 * multiplier kept on it, so a later change never touches what was earned. An individual rate the
 * owner set (ruling 94) still holds wherever it is better than the level.
 */
export async function ambassadorStanding(
  ctx: Pick<AppContext, 'repository' | 'config'>,
  kind: ReferralKind,
  id: string,
): Promise<AmbassadorStanding> {
  const settings = ctx.config.ambassador;
  let businesses = 0;
  for (const shop of await ctx.repository.partnerShops.list()) {
    if (shop.ambassadorKind !== kind || shop.ambassadorId !== id) continue;
    if (shop.status !== 'approved' || !ambassadorMayEarn(shop)) continue;
    if ((await branchRate(ctx, shop)) === 'other_branch') continue;
    businesses += 1;
  }
  const level = ambassadorLevelFor(businesses, settings);
  const agreement = await ctx.repository.ambassadors.findAgreement(kind, id);
  const kept = agreement?.shareMultiplier ?? 1;
  const individual = Number.isFinite(kept) && kept > 0 ? kept : 1;
  const individualPercent = individualRatePercent(individual, settings);
  const standard = standardRatePercent(settings);
  const restaurantPercent = Math.max(level.ratePercent, individualPercent);
  return {
    businesses,
    level,
    restaurantPercent,
    restaurantMultiplier: individualRateMultiplier(restaurantPercent, settings),
    // On a shop's orders the level changes nothing. An individual rate lifts it in proportion:
    // one set before ruling 107 was worked out on the old standard, one set since on today's.
    groceryMultiplier:
      individualPercent >= standard ? individualPercent / standard : Math.max(1, individual),
  };
}

/**
 * For how many months one business earns its Ambassador (ruling 107): their level's, or the 12 of
 * the earlier terms for a business approved before they agreed to today's.
 */
export function shareMonths(
  ctx: Pick<AppContext, 'config'>,
  agreement: AmbassadorAgreement | null,
  shop: Pick<PartnerShop, 'approvedAt'>,
  level: AmbassadorLevel,
): number {
  const earlier =
    agreement !== null &&
    (agreement.termsVersion !== AMBASSADOR_TERMS_VERSION ||
      (shop.approvedAt !== null && shop.approvedAt.getTime() < agreement.agreedAt.getTime()));
  return earlier ? Math.max(ctx.config.ambassador.earlierTermsMonths, level.months) : level.months;
}

/** "2026-10": the calendar month an entry counts in. */
function monthKey(at: Date): string {
  return at.toISOString().slice(0, 7);
}

/**
 * Whether this shop earns its Ambassador the full share, or a quarter as another branch of a
 * business they introduced: a listing marked a branch of another listing tied to the same
 * Ambassador.
 */
export async function branchRate(
  ctx: Pick<AppContext, 'repository'>,
  shop: PartnerShop,
): Promise<'introduced' | 'other_branch'> {
  if (!shop.branchOfShopId || shop.branchOfShopId === shop.id) return 'introduced';
  const main = await ctx.repository.partnerShops.findById(shop.branchOfShopId);
  return main &&
    main.ambassadorKind === shop.ambassadorKind &&
    main.ambassadorId === shop.ambassadorId
    ? 'other_branch'
    : 'introduced';
}

/**
 * An Ambassador's earnings this calendar month passed the review figure: the owner is told once
 * that month, to check before paying.
 */
async function reviewIfHigh(
  ctx: MoneyContext,
  kind: ReferralKind,
  id: string,
  at: Date,
  log?: FastifyBaseLogger,
): Promise<void> {
  const month = monthKey(at);
  const monthPence = (await ctx.repository.ambassadors.listFor(kind, id))
    .filter((entry) => earning(entry) && monthKey(entry.at) === month)
    .reduce((sum, entry) => sum + entry.amountPence, 0);
  if (!ambassadorNeedsReview(monthPence, ctx.config.ambassador)) return;
  const account = await findAccount(ctx, kind, id);
  const figure = rewardWords(
    ctx.config.ambassador.reviewAbovePence,
    ctx.config.store.currencySymbol,
  );
  await askOwner(
    ctx,
    {
      kind: 'ambassador_review',
      subjectId: `${kind}:${id}:${month}`,
      summary: `${account?.name ?? 'An Ambassador'}'s Ambassador earnings are over ${figure} this month. Please check before paying.`,
      options: 'acknowledge',
    },
    log,
  );
}

/** Removed for fraud (Anthony, 31 October 2026): they earn nothing more, from any business. */
async function removedAmbassador(
  ctx: Pick<AppContext, 'repository'>,
  kind: ReferralKind,
  id: string,
): Promise<boolean> {
  return (await ctx.repository.ambassadors.findAgreement(kind, id))?.status === 'removed';
}

/** What is earned: a share, a bonus, a prize or the first-business bonus (ruling 91). */
const EARNED_KINDS = new Set<AmbassadorEntry['kind']>([
  'share',
  'bonus',
  'prize',
  'first-business-bonus',
  'restaurant-bonus',
]);

/** A share or bonus that counts: never one held for a check (31 October 2026). */
function earning(entry: AmbassadorEntry): boolean {
  return EARNED_KINDS.has(entry.kind) && entry.heldAt === null;
}

/**
 * An order delivered: each Ambassador of an approved shop in it earns their share of Ozi's profit,
 * if the order is within 12 months of that shop's approval: the full share for the branch they
 * introduced, a quarter for another branch of it. The order is read again from the database, so
 * only a real, delivered order earns. Pending for `holdDays`. Once per order and shop. Never
 * throws.
 */
export async function creditAmbassadorShares(
  ctx: MoneyContext,
  delivered: Pick<Order, 'id'>,
  log?: FastifyBaseLogger,
): Promise<AmbassadorEntry[]> {
  const made: AmbassadorEntry[] = [];
  try {
    const order = await ctx.repository.orders.findById(delivered.id);
    if (!order || !EARNS.has(order.status) || !order.deliveredAt) return made;
    const at = order.deliveredAt;
    for (const { shop, profitPence, base } of (await profitByShop(ctx, order)).values()) {
      if (!shop.ambassadorKind || !shop.ambassadorId) continue;
      if (shop.status !== 'approved') continue;
      // Not until the business has confirmed its Ambassador with its own code (31 October 2026).
      if (!ambassadorMayEarn(shop)) continue;
      // Removed for fraud (31 October 2026): nothing more is earned.
      if (await removedAmbassador(ctx, shop.ambassadorKind, shop.ambassadorId)) continue;
      const standing = await ambassadorStanding(ctx, shop.ambassadorKind, shop.ambassadorId);
      const agreement = await ambassadorAgreement(ctx, shop.ambassadorKind, shop.ambassadorId);
      const months = shareMonths(ctx, agreement, shop, standing.level);
      if (!withinAmbassadorMonths(shop.approvedAt, at, { months })) continue;
      // At their rate now (rulings 94 and 107), kept on the share: a later change never touches it.
      const shareMultiplier =
        base.kind === 'restaurant' ? standing.restaurantMultiplier : standing.groceryMultiplier;
      const amountPence = await shareWorth(ctx, order, shop, base, false, shareMultiplier);
      if (amountPence <= 0) continue;
      // Only orders from real, distinct Shoppers count (31 October 2026): one that looks like the
      // Ambassador's or the owner's own is held for a person, and staff are told.
      const heldReason = await selfDealingReason(ctx, order, shop);
      const entry = await ctx.repository.ambassadors.add({
        ambassadorKind: shop.ambassadorKind,
        ambassadorId: shop.ambassadorId,
        kind: 'share',
        partnerShopId: shop.id,
        orderId: order.id,
        profitPence,
        amountPence,
        availableAt: ambassadorAvailableAt(at, ctx.config.ambassador),
        reference: `share:${order.id}:${shop.id}`,
        recordedBy: null,
        at,
        shareMultiplier,
        ...(heldReason ? { heldAt: ctx.now(), heldReason } : {}),
      });
      if (!entry) continue;
      made.push(entry);
      if (entry.heldAt) {
        await raiseHeldShare(ctx, entry, shop, log);
        continue;
      }
      await reviewIfHigh(ctx, entry.ambassadorKind, entry.ambassadorId, at, log);
    }
  } catch (failure) {
    log?.warn({ orderId: delivered.id, err: failure }, 'An Ambassador share could not be recorded');
  }
  return made;
}

/**
 * Brings every share on one order up to date with the order's final state. A pending share
 * simply follows it. An available share keeps its worth, and anything given back since is a
 * deduction line, made once and only ever made larger, taken off what is available next.
 */
export async function reconcileOrder(ctx: MoneyContext, orderId: string): Promise<void> {
  const entries = await ctx.repository.ambassadors.listForOrder(orderId);
  const shares = entries.filter((entry) => entry.kind === 'share');
  if (shares.length === 0) return;
  const order = await ctx.repository.orders.findById(orderId);
  const now = ctx.now().getTime();
  const profits = order ? await profitByShop(ctx, order) : new Map();
  for (const share of shares) {
    const found = share.partnerShopId ? profits.get(share.partnerShopId) : undefined;
    // At the rate the share was made at (ruling 94), never the Ambassador's rate now.
    const worth =
      order && found
        ? await shareWorth(
            ctx,
            order,
            found.shop,
            found.base,
            share.disputedAt !== null,
            share.shareMultiplier ?? 1,
          )
        : 0;
    const pending = share.availableAt !== null && share.availableAt.getTime() > now;
    // A share held for a check follows its order as a pending one does: never a deduction.
    if (pending || share.heldAt !== null) {
      if (worth < share.amountPence) {
        await ctx.repository.ambassadors.updateEntry(share.id, { amountPence: worth });
      }
      continue;
    }
    const owed = Math.max(0, share.amountPence - worth);
    if (owed === 0) continue;
    const reference = `deduction:${share.id}`;
    const earlier = entries.find((entry) => entry.reference === reference);
    if (!earlier) {
      await ctx.repository.ambassadors.add({
        ambassadorKind: share.ambassadorKind,
        ambassadorId: share.ambassadorId,
        kind: 'deduction',
        partnerShopId: share.partnerShopId,
        orderId,
        profitPence: 0,
        amountPence: owed,
        reference,
        recordedBy: null,
        at: ctx.now(),
      });
    } else if (owed > earlier.amountPence) {
      await ctx.repository.ambassadors.updateEntry(earlier.id, { amountPence: owed });
    }
  }
}

/** Every order an Ambassador has a share on, brought up to date. */
export async function reconcileAmbassador(
  ctx: MoneyContext,
  kind: ReferralKind,
  id: string,
): Promise<void> {
  const orders = new Set(
    (await ctx.repository.ambassadors.listFor(kind, id))
      .filter((entry) => entry.kind === 'share' && entry.orderId)
      .map((entry) => entry.orderId!),
  );
  for (const orderId of orders) await reconcileOrder(ctx, orderId);
}

/**
 * A card chargeback (Stripe's `charge.dispute.created`) on a Shopper's payment: every share on the
 * orders it paid for is worth nothing, and a share already available becomes a deduction. Gives
 * how many shares it touched.
 */
export async function ambassadorChargeback(
  ctx: MoneyContext,
  paymentIntentId: string,
): Promise<number> {
  let touched = 0;
  const orders = new Map<string, Order | null>();
  for (const entry of await ctx.repository.ambassadors.list()) {
    if (entry.kind !== 'share' || !entry.orderId || entry.disputedAt) continue;
    if (!orders.has(entry.orderId)) {
      orders.set(entry.orderId, await ctx.repository.orders.findById(entry.orderId));
    }
    if (orders.get(entry.orderId)?.stripePaymentIntentId !== paymentIntentId) continue;
    await ctx.repository.ambassadors.updateEntry(entry.id, { disputedAt: ctx.now() });
    touched += 1;
  }
  for (const [orderId, order] of orders) {
    if (order?.stripePaymentIntentId === paymentIntentId) await reconcileOrder(ctx, orderId);
  }
  return touched;
}

/**
 * The one-off share of each introduced business's first Partner Plus payment, once that payment
 * is confirmed (a Partner Plus payment of more than nothing: the free month does not count).
 * Pending for `holdDays` from the payment, as a share is from a delivery.
 */
export async function settlePlusBonuses(
  ctx: MoneyContext,
  shops: readonly PartnerShop[],
  log?: FastifyBaseLogger,
): Promise<void> {
  for (const shop of shops) {
    if (!shop.ambassadorKind || !shop.ambassadorId) continue;
    if (!ambassadorMayEarn(shop)) continue;
    if (await removedAmbassador(ctx, shop.ambassadorKind, shop.ambassadorId)) continue;
    const first = (await ctx.repository.partnerPayments.listForShop(shop.id))
      .filter((payment) => payment.kind === 'plan' && payment.amountPence > 0)
      .sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime())[0];
    if (!first) continue;
    const amountPence = ambassadorPlanSharePence(first.amountPence, ctx.config.ambassador);
    if (amountPence <= 0) continue;
    const entry = await ctx.repository.ambassadors.add({
      ambassadorKind: shop.ambassadorKind,
      ambassadorId: shop.ambassadorId,
      kind: 'bonus',
      partnerShopId: shop.id,
      orderId: null,
      profitPence: first.amountPence,
      amountPence,
      availableAt: ambassadorAvailableAt(first.paidAt, ctx.config.ambassador),
      reference: `bonus:${shop.id}`,
      recordedBy: null,
      at: first.paidAt,
    });
    if (entry) await reviewIfHigh(ctx, entry.ambassadorKind, entry.ambassadorId, entry.at, log);
  }
}

/* ------------------------------------------------------------------ what is owed */

export interface DeductionLine {
  at: Date;
  amountPence: number;
  /** "A refund on an order from Corner Shop, taken off." */
  words: string;
}

export interface AmbassadorSummary {
  businesses: Array<{
    id: string;
    name: string;
    approved: boolean;
    /** Another branch of a business they introduced: a quarter of the share. */
    branch: boolean;
    /** When its months of shares end, once approved. */
    shareEnds: Date | null;
    earnedPence: number;
  }>;
  /** Every share and bonus, pending or not, after refunds. */
  earnedPence: number;
  earnedThisMonthPence: number;
  /** Waiting for the refund window to pass. */
  pendingPence: number;
  /** Can be paid now: available earnings, less deductions, payments and withdrawals waiting. */
  availablePence: number;
  paidPence: number;
  deductionsPence: number;
  deductions: DeductionLine[];
  /** Asked for, waiting for staff to approve. */
  withdrawingPence: number;
  /**
   * Deductions not yet covered by later earnings: taken off what becomes available next. Zero
   * almost always.
   */
  shortfallPence: number;
  /** At least the minimum is available: it can be paid or withdrawn. */
  payable: boolean;
  /** Unpaid shares cancelled when they were removed for fraud (31 October 2026). */
  cancelledPence: number;
  /** Shares held for a person to check (31 October 2026): not counted until released. */
  heldPence: number;
}

/**
 * What one Ambassador has earned, has pending, has available, has been paid and has had taken
 * off, with their businesses. Brought up to date with every order first.
 */
export async function ambassadorSummary(
  ctx: MoneyContext,
  kind: ReferralKind,
  id: string,
): Promise<AmbassadorSummary> {
  const shops = (await ctx.repository.partnerShops.list()).filter(
    (shop) => shop.ambassadorKind === kind && shop.ambassadorId === id,
  );
  await settlePlusBonuses(ctx, shops);
  // The bonuses for each restaurant (ruling 107), credited the moment they are due.
  await settleRestaurantBonuses(ctx, kind, id);
  await reconcileAmbassador(ctx, kind, id);
  const branches = new Set<string>();
  for (const shop of shops) {
    if ((await branchRate(ctx, shop)) === 'other_branch') branches.add(shop.id);
  }
  const names = new Map(
    (await ctx.repository.partnerShops.list()).map((shop) => [shop.id, shop.name]),
  );
  const entries = await ctx.repository.ambassadors.listFor(kind, id);
  const standing = await ambassadorStanding(ctx, kind, id);
  const agreement = await ambassadorAgreement(ctx, kind, id);
  const at = ctx.now();
  const sum = (rows: AmbassadorEntry[]) => rows.reduce((total, row) => total + row.amountPence, 0);
  const earnings = entries.filter(earning);
  const isPending = (entry: AmbassadorEntry) =>
    entry.availableAt !== null && entry.availableAt.getTime() > at.getTime();
  const deductions = entries.filter((entry) => entry.kind === 'deduction');
  const paidPence = sum(entries.filter((entry) => entry.kind === 'payment'));
  const withdrawingPence = (await ctx.repository.ambassadors.listWithdrawalsFor(kind, id))
    .filter((withdrawal) => withdrawal.status === 'waiting_approval')
    .reduce((total, withdrawal) => total + withdrawal.amountPence, 0);
  // Never below zero: a deduction bigger than what is available waits for the next earnings.
  const netPence =
    sum(earnings.filter((entry) => !isPending(entry))) -
    sum(deductions) -
    paidPence -
    withdrawingPence;
  const availablePence = Math.max(0, netPence);
  const month = monthKey(at);
  const symbol = ctx.config.store.currencySymbol;
  return {
    businesses: shops.map((shop) => ({
      id: shop.id,
      name: shop.name,
      approved: shop.status === 'approved',
      branch: branches.has(shop.id),
      shareEnds: shop.approvedAt
        ? ambassadorShareEnds(shop.approvedAt, {
            months: shareMonths(ctx, agreement, shop, standing.level),
          })
        : null,
      earnedPence: sum(earnings.filter((entry) => entry.partnerShopId === shop.id)),
    })),
    earnedPence: sum(earnings),
    earnedThisMonthPence: sum(earnings.filter((entry) => monthKey(entry.at) === month)),
    pendingPence: sum(earnings.filter(isPending)),
    availablePence,
    paidPence,
    deductionsPence: sum(deductions),
    deductions: deductions.map((entry) => ({
      at: entry.at,
      amountPence: entry.amountPence,
      words: `A refund on an order from ${names.get(entry.partnerShopId ?? '') ?? 'a business'} came after your share was available: ${formatPence(entry.amountPence, symbol)} taken off.`,
    })),
    withdrawingPence,
    shortfallPence: Math.max(0, -netPence),
    payable: ambassadorPayable(availablePence, ctx.config.ambassador),
    cancelledPence: entries.reduce((total, entry) => total + entry.cancelledPence, 0),
    heldPence: sum(entries.filter((entry) => entry.heldAt !== null)),
  };
}

/** Every Ambassador, for staff: whoever has introduced a business, the most available first. */
export async function ambassadorLog(ctx: ReferralContext, search = '') {
  const keys = new Map<string, { kind: ReferralKind; id: string }>();
  for (const shop of await ctx.repository.partnerShops.list()) {
    if (shop.ambassadorKind && shop.ambassadorId) {
      keys.set(`${shop.ambassadorKind}:${shop.ambassadorId}`, {
        kind: shop.ambassadorKind,
        id: shop.ambassadorId,
      });
    }
  }
  const wanted = search.trim().toLowerCase();
  const rows = [];
  for (const { kind, id } of keys.values()) {
    const account = await findAccount(ctx, kind, id);
    if (!account) continue;
    if (
      wanted !== '' &&
      ![account.name, KIND_WORDS[kind], account.area].some((text) =>
        text.toLowerCase().includes(wanted),
      )
    ) {
      continue;
    }
    const agreement = await ambassadorAgreement(ctx, kind, id);
    const withdrawals = await ctx.repository.ambassadors.listWithdrawalsFor(kind, id);
    rows.push({
      kind,
      id,
      name: account.name,
      kindWords: KIND_WORDS[kind],
      area: account.area,
      flagged: Boolean(agreement?.flaggedAt),
      flagReason: agreement?.flagReason ?? null,
      waitingWithdrawals: withdrawals
        .filter((withdrawal) => withdrawal.status === 'waiting_approval')
        .map((withdrawal) => ({
          id: withdrawal.id,
          amountPence: withdrawal.amountPence,
          requestedAt: withdrawal.requestedAt,
          waitingReason: withdrawal.waitingReason,
        })),
      ...(await ambassadorSummary(ctx, kind, id)),
    });
  }
  return rows.sort(
    (a, b) =>
      b.availablePence - a.availablePence ||
      b.pendingPence - a.pendingPence ||
      a.name.localeCompare(b.name),
  );
}

/**
 * Staff paid an Ambassador by hand what is AVAILABLE to them, never what is pending: recorded
 * with who marked it, once at least the minimum is available.
 */
export async function markAmbassadorPaid(
  ctx: ReferralContext,
  kind: ReferralKind,
  id: string,
  by: string,
): Promise<{ message: string; amountPence: number }> {
  const account = await findAccount(ctx, kind, id);
  if (!account) throw new NotFoundError('Ambassador');
  // Paid only once approved, as a withdrawal is (Anthony, 30 October 2026).
  // Somebody removed for fraud may still be paid by hand what is left once the shares from the
  // businesses marked as fraud are cancelled (31 October 2026).
  const agreement = await ambassadorAgreement(ctx, kind, id);
  if (agreement && !ambassadorApproved(agreement.status) && agreement.status !== 'removed') {
    throw new ConflictError(
      agreement.status === 'suspended'
        ? `${account.name} is suspended, so their earnings are held. They are released in full if the suspension is lifted.`
        : `${account.name} is not an approved Ambassador yet, so nothing can be paid. Their earnings keep adding up.`,
    );
  }
  const summary = await ambassadorSummary(ctx, kind, id);
  if (!summary.payable) {
    throw new ConflictError(
      `Nothing can be paid yet: they are paid once at least ${rewardWords(ctx.config.ambassador.payoutMinimumPence, ctx.config.store.currencySymbol)} is available. Earnings stay pending for ${ctx.config.ambassador.holdDays} days after each delivery.`,
    );
  }
  const at = ctx.now();
  await ctx.repository.ambassadors.add({
    ambassadorKind: kind,
    ambassadorId: id,
    kind: 'payment',
    partnerShopId: null,
    orderId: null,
    profitPence: 0,
    amountPence: summary.availablePence,
    reference: `payment:${kind}:${id}:${at.getTime()}`,
    recordedBy: by,
    at,
  });
  return {
    message: `${account.name} is marked paid ${formatPence(summary.availablePence, ctx.config.store.currencySymbol)}, by ${by}.`,
    amountPence: summary.availablePence,
  };
}

/* ------------------------------------------------------------------ withdrawals */

type PayContext = Pick<AppContext, 'repository' | 'config' | 'now' | 'payments'> &
  Partial<Pick<AppContext, 'env'>>;

async function agreed(
  ctx: Pick<AppContext, 'repository'>,
  kind: ReferralKind,
  id: string,
): Promise<AmbassadorAgreement> {
  const agreement = await ambassadorAgreement(ctx, kind, id);
  if (!agreement) {
    throw new ConflictError('Please become an Ozi Ambassador first, agreeing to the terms.');
  }
  return agreement;
}

/** What a suspended Ambassador is told about their earnings (Anthony, 31 October 2026). */
export const HELD_WORDS =
  'Your earnings from real, completed orders are kept safe, and released in full if the suspension is lifted.';

/** Why a withdrawal, or the Toolkit, waits: in plain words for each status. */
export function notApprovedWords(status: AmbassadorAgreement['status']): string {
  switch (status) {
    case 'suspended':
      return `Your Ambassador account is suspended, so withdrawals wait. ${HELD_WORDS} Please contact us.`;
    case 'removed':
      return 'You were removed as an Ozi Ambassador, so there are no withdrawals. If anything is still owed to you, we will contact you.';
    case 'declined':
      return 'Your Ambassador application was not approved, so there is nothing to withdraw.';
    case 'documents_needed':
      return 'Your earnings keep adding up. To withdraw them, please send your documents and have a short chat with us first.';
    default:
      return 'You can withdraw once your Ambassador application is approved.';
  }
}

/** Their own Stripe account for withdrawals: a Runner's payout account, or one made for this. */
async function payoutAccountOf(
  ctx: Pick<AppContext, 'repository'>,
  agreement: AmbassadorAgreement,
): Promise<string | null> {
  if (agreement.stripeConnectedAccountId) return agreement.stripeConnectedAccountId;
  if (agreement.accountKind === 'runner') {
    const runner = await ctx.repository.runners.findById(agreement.accountId);
    return runner?.stripeConnectedAccountId ?? null;
  }
  return null;
}

/** Where each kind of account comes back to after Stripe's form. */
const DASHBOARD: Record<ReferralKind, string> = {
  shopper: '/settings',
  runner: '/runner/home',
  partner: '/partner',
  organisation: '/organisation',
};

/**
 * Setting up, or carrying on setting up, where withdrawals go: a one-time link to Stripe's own
 * form, where the bank details go straight to Stripe, as the Runners' do (routes/payouts.ts).
 */
export async function ambassadorBankSetup(
  ctx: PayContext,
  kind: ReferralKind,
  id: string,
  webOrigin: string,
): Promise<{ url: string }> {
  const agreement = await agreed(ctx, kind, id);
  let accountId = await payoutAccountOf(ctx, agreement);
  if (!accountId) {
    accountId = (await ctx.payments.createConnectedAccount({ ambassador: `${kind}:${id}` })).id;
    await ctx.repository.ambassadors.updateAgreement(agreement.id, {
      stripeConnectedAccountId: accountId,
    });
  }
  const back = `${webOrigin}${DASHBOARD[kind]}`;
  return ctx.payments.createOnboardingLink({
    accountId,
    returnUrl: `${back}?bank=back`,
    refreshUrl: `${back}?bank=again`,
  });
}

/** Whether their Stripe account is ready to be paid into. Never throws. */
export async function ambassadorBankReady(
  ctx: Pick<AppContext, 'repository' | 'payments'>,
  kind: ReferralKind,
  id: string,
): Promise<boolean> {
  const agreement = await ambassadorAgreement(ctx, kind, id);
  if (!agreement) return false;
  const accountId = await payoutAccountOf(ctx, agreement);
  if (!accountId) return false;
  try {
    return (await ctx.payments.getConnectedAccount(accountId)).transfersActive;
  } catch {
    return false;
  }
}

/** What has gone to their bank this calendar month already, by withdrawal. */
async function withdrawnThisMonth(ctx: MoneyContext, kind: ReferralKind, id: string) {
  const month = monthKey(ctx.now());
  return (await ctx.repository.ambassadors.listWithdrawalsFor(kind, id))
    .filter((row) => row.status === 'sent' && monthKey(row.decidedAt ?? row.requestedAt) === month)
    .reduce((total, row) => total + row.amountPence, 0);
}

/** Sends a withdrawal by Stripe, and records the payment once it has gone. */
async function sendWithdrawal(
  ctx: PayContext,
  withdrawal: AmbassadorWithdrawal,
  accountId: string,
  by: string,
  log?: FastifyBaseLogger,
): Promise<AmbassadorWithdrawal> {
  const at = ctx.now();
  try {
    const transfer = await ctx.payments.createTransfer({
      amountPence: withdrawal.amountPence,
      currency: ctx.config.fees.currency,
      destinationAccountId: accountId,
      orderId: `ambassador-withdrawal:${withdrawal.id}`,
      description: `${ctx.config.productName} Ambassador earnings`,
      idempotencyKey: `ambassador-withdrawal:${withdrawal.id}`,
    });
    // The payment line first, while the withdrawal still holds the money back: never twice.
    await ctx.repository.ambassadors.add({
      ambassadorKind: withdrawal.ambassadorKind,
      ambassadorId: withdrawal.ambassadorId,
      kind: 'payment',
      partnerShopId: null,
      orderId: null,
      profitPence: 0,
      amountPence: withdrawal.amountPence,
      reference: `withdrawal:${withdrawal.id}`,
      recordedBy: by,
      at,
    });
    return ctx.repository.ambassadors.updateWithdrawal(withdrawal.id, {
      status: 'sent',
      decidedAt: at,
      decidedBy: by,
      stripeTransferId: transfer.id,
    });
  } catch (failure) {
    log?.warn({ err: failure, withdrawalId: withdrawal.id }, 'An Ambassador withdrawal failed');
    return ctx.repository.ambassadors.updateWithdrawal(withdrawal.id, {
      status: 'failed',
      decidedAt: at,
      decidedBy: by,
      failure: failure instanceof Error ? failure.message : 'Stripe did not take it.',
    });
  }
}

/**
 * An Ambassador asks for everything AVAILABLE to go to their bank, once it is at least the
 * minimum. Sent at once, unless it takes this month's withdrawals over the review figure or they
 * are flagged: then it waits for staff, and the money is held back for it meanwhile.
 */
export async function requestWithdrawal(
  ctx: PayContext,
  kind: ReferralKind,
  id: string,
  log?: FastifyBaseLogger,
): Promise<{ withdrawal: AmbassadorWithdrawal; message: string }> {
  const agreement = await agreed(ctx, kind, id);
  // Withdrawals only once approved (Anthony, 30 October 2026): a grandfathered Ambassador's
  // earnings keep adding up, and wait for their documents and the chat.
  if (!ambassadorApproved(agreement.status)) {
    throw new ConflictError(notApprovedWords(agreement.status));
  }
  // Terms changed since they agreed (30 October 2026): their link still works and earnings keep
  // coming in, but a withdrawal waits until they agree to the new terms.
  if (ambassadorTermsChanged(agreement)) {
    throw new ConflictError(TERMS_CHANGED_WORDS);
  }
  const symbol = ctx.config.store.currencySymbol;
  const rates = ctx.config.ambassador;
  const summary = await ambassadorSummary(ctx, kind, id);
  if (!summary.payable) {
    throw new ConflictError(
      `You can withdraw once at least ${rewardWords(rates.payoutMinimumPence, symbol)} is available. You have ${formatPence(summary.availablePence, symbol)} available now.`,
    );
  }
  const accountId = await payoutAccountOf(ctx, agreement);
  if (!accountId || !(await ambassadorBankReady(ctx, kind, id))) {
    throw new ConflictError('Please set up your bank details with Stripe first.');
  }
  const amountPence = summary.availablePence;
  let waitingReason: string | null = null;
  if (agreement.flaggedAt) {
    waitingReason = 'A person checks your withdrawals before they are sent.';
  } else if (rates.ownerApprovesEveryPayment) {
    // Ruling 107: the sums are the app's, and the yes is always the founder's.
    waitingReason = 'The founder approves every payment before it is sent.';
  } else if ((await withdrawnThisMonth(ctx, kind, id)) + amountPence > rates.reviewAbovePence) {
    waitingReason = `Withdrawals over ${rewardWords(rates.reviewAbovePence, symbol)} in a month are checked by a person first.`;
  }
  const withdrawal = await ctx.repository.ambassadors.createWithdrawal({
    ambassadorKind: kind,
    ambassadorId: id,
    amountPence,
    status: 'waiting_approval',
    waitingReason,
    requestedAt: ctx.now(),
  });
  const money = formatPence(amountPence, symbol);
  if (waitingReason) {
    const account = await findAccount(ctx, kind, id);
    await askOwner(
      ctx,
      {
        kind: 'ambassador_review',
        subjectId: `withdrawal:${withdrawal.id}`,
        summary: `${account?.name ?? 'An Ambassador'} has ${money} of Ambassador earnings ready to be paid. Approve it to send it to their bank.`,
        options: 'decide',
      },
      log,
    );
    return {
      withdrawal,
      message: `Your withdrawal of ${money} is waiting for a person to approve it. ${waitingReason}`,
    };
  }
  const sent = await sendWithdrawal(ctx, withdrawal, accountId, 'Ambassador withdrawal', log);
  if (sent.status !== 'sent') {
    return {
      withdrawal: sent,
      message:
        'Your withdrawal could not be sent just now. Nothing was taken off. Please try again later.',
    };
  }
  return {
    withdrawal: sent,
    message: `${money} is on its way to your bank. Stripe usually pays it in within a few working days.`,
  };
}

/**
 * Every hour (ruling 107): whatever is available to an approved Ambassador is put up for payment
 * by itself, so they never have to ask, and the founder only says yes. Nobody is put up twice at
 * once, more often than every `automaticPaymentEveryDays`, before their bank details are set up,
 * or while their terms wait to be agreed to. Nothing is ever sent from here without that yes.
 * Never throws.
 */
export async function sweepAmbassadorPayments(
  ctx: PayContext,
  log?: FastifyBaseLogger,
): Promise<number> {
  const settings = ctx.config.ambassador;
  if (settings.automaticPaymentEveryDays === 0 || !settings.ownerApprovesEveryPayment) return 0;
  let putUp = 0;
  for (const agreement of await ctx.repository.ambassadors.listAgreements()) {
    const { accountKind: kind, accountId: id } = agreement;
    try {
      if (!ambassadorApproved(agreement.status) || ambassadorTermsChanged(agreement)) continue;
      const earlier = await ctx.repository.ambassadors.listWithdrawalsFor(kind, id);
      if (earlier.some((row) => row.status === 'waiting_approval')) continue;
      const since = ctx.now().getTime() - settings.automaticPaymentEveryDays * 86_400_000;
      if (earlier.some((row) => row.requestedAt.getTime() > since)) continue;
      if (!(await ambassadorSummary(ctx, kind, id)).payable) continue;
      if (!(await ambassadorBankReady(ctx, kind, id))) continue;
      await requestWithdrawal(ctx, kind, id, log);
      putUp += 1;
    } catch (failure) {
      log?.warn({ err: failure, kind, id }, 'An Ambassador payment could not be put up');
    }
  }
  return putUp;
}

/**
 * Who may say yes to an Ambassador's payment (ruling 107): the founder alone, signed in as
 * himself, while `ownerApprovesEveryPayment` is on. Staff can still refuse one, which pays nothing.
 */
export function assertMayPayAmbassadors(
  ctx: Pick<AppContext, 'config'>,
  actor: { readonly isOwner: boolean },
): void {
  if (ctx.config.ambassador.ownerApprovesEveryPayment && !actor.isOwner) {
    throw new ForbiddenError('Only the founder approves payments to Ambassadors.');
  }
}

/** A withdrawal that was waiting is approved: it is sent now. */
export async function approveWithdrawal(
  ctx: PayContext,
  withdrawalId: string,
  by: string,
  log?: FastifyBaseLogger,
): Promise<{ message: string }> {
  const withdrawal = await ctx.repository.ambassadors.findWithdrawal(withdrawalId);
  if (!withdrawal) throw new NotFoundError('withdrawal');
  if (withdrawal.status !== 'waiting_approval') {
    throw new ConflictError('That withdrawal is not waiting for approval.');
  }
  const agreement = await agreed(ctx, withdrawal.ambassadorKind, withdrawal.ambassadorId);
  // Held while suspended, and never sent once removed (Anthony, 31 October 2026).
  if (!ambassadorApproved(agreement.status)) {
    throw new ConflictError(
      agreement.status === 'suspended'
        ? 'They are suspended, so their withdrawals are held until the suspension is lifted.'
        : 'They are not an approved Ambassador, so this withdrawal cannot be sent. Please refuse it.',
    );
  }
  // A deduction since it was asked for can leave less to send than was held back for it.
  const summary = await ambassadorSummary(ctx, withdrawal.ambassadorKind, withdrawal.ambassadorId);
  if (summary.shortfallPence > 0) {
    throw new ConflictError(
      'A refund since it was asked for leaves less available than this withdrawal. Please refuse it; they can ask again for what is available.',
    );
  }
  const accountId = await payoutAccountOf(ctx, agreement);
  if (!accountId) throw new ConflictError('They have not set up their bank details with Stripe.');
  const sent = await sendWithdrawal(ctx, withdrawal, accountId, by, log);
  const money = formatPence(withdrawal.amountPence, ctx.config.store.currencySymbol);
  return {
    message:
      sent.status === 'sent'
        ? `The withdrawal of ${money} is approved and sent, by ${by}.`
        : `Stripe did not take the withdrawal of ${money}: ${sent.failure ?? 'no reason given'}. Nothing was paid.`,
  };
}

/** Staff refuse a withdrawal that was waiting: the money stays available to them. */
export async function refuseWithdrawal(
  ctx: MoneyContext,
  withdrawalId: string,
  by: string,
): Promise<{ message: string }> {
  const withdrawal = await ctx.repository.ambassadors.findWithdrawal(withdrawalId);
  if (!withdrawal) throw new NotFoundError('withdrawal');
  if (withdrawal.status !== 'waiting_approval') {
    throw new ConflictError('That withdrawal is not waiting for approval.');
  }
  await ctx.repository.ambassadors.updateWithdrawal(withdrawal.id, {
    status: 'refused',
    decidedAt: ctx.now(),
    decidedBy: by,
  });
  return {
    message: `The withdrawal of ${formatPence(withdrawal.amountPence, ctx.config.store.currencySymbol)} is refused, by ${by}. Nothing was paid.`,
  };
}

/** Staff flag an Ambassador, so every withdrawal waits for a person, or take the flag off. */
export async function flagAmbassador(
  ctx: MoneyContext,
  kind: ReferralKind,
  id: string,
  flagged: boolean,
  reason: string,
): Promise<{ message: string }> {
  const agreement = await agreed(ctx, kind, id);
  await ctx.repository.ambassadors.updateAgreement(agreement.id, {
    flaggedAt: flagged ? ctx.now() : null,
    flagReason: flagged ? reason : null,
  });
  const account = await findAccount(ctx, kind, id);
  return {
    message: flagged
      ? `${account?.name ?? 'They'} is flagged: every withdrawal waits for a person.`
      : `The flag on ${account?.name ?? 'them'} is taken off.`,
  };
}

/** Words for a withdrawal, as the Ambassador sees it. */
export function withdrawalWords(withdrawal: AmbassadorWithdrawal, symbol: string): string {
  const money = formatPence(withdrawal.amountPence, symbol);
  switch (withdrawal.status) {
    case 'waiting_approval':
      return `${money}: waiting for a person to approve it.`;
    case 'sent':
      return `${money}: sent to your bank.`;
    case 'refused':
      return `${money}: not sent. Please contact us.`;
    case 'failed':
      return `${money}: could not be sent. Nothing was taken off.`;
  }
}
