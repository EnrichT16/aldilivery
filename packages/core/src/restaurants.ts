/**
 * Restaurant, café and takeaway pricing (Anthony, 30 October 2026). Separate from groceries:
 * grocery pricing is exactly as it was. Every figure comes from `restaurants` in
 * config/store.json (Rule Nine).
 *
 * For an order from a food partner (a restaurant, café or takeaway; never a shop or a service):
 *
 * - Changed 1 January 2027 (ruling 107, Anthony, docs/changes/price-model-2027.md): a dish costs
 *   the restaurant's own menu price, with NO item charge on top, and a flat fee in place of
 *   delivery: `partnerFeePence` (£3.99) from a restaurant that gives Ozi the partner discount
 *   (`preferredDiscountPercent`), or `partnerMemberFeePence` (£2.99) on any monthly plan; and
 *   `feePence` (£6.99) from a restaurant with no such deal, on every plan. The Runner is paid as
 *   always (Rule Two): from a partner, the fee and Ozi's discount together cover it.
 * - The smallest restaurant order is `minimumOrderPence` (£12) of dishes. Below it, the order
 *   cannot be sent, and the Shopper is told so plainly.
 * - Restaurants pay Ozi no commission. A restaurant may instead agree a discount for Ozi: it
 *   sells to Ozi at its shop price less that percentage. The Shopper still sees and pays the
 *   shop price; the Runner pays the restaurant the discounted amount at the counter; Ozi keeps
 *   the difference.
 * - Mark-up (Anthony's final ruling, 30 October 2026): a partner, a restaurant or a grocery shop,
 *   may also have an agreed mark-up percentage, recorded by staff (0 unless set, at most
 *   `maximumMarkupPercent`, 100%). The Shopper sees and pays the shop price with the mark-up on
 *   it (`markedUpPricePence`: £10 at 50% is £15), then the fee. The Runner pays the counter price, the shop price less the discount.
 *   Ozi keeps the mark-up and the discount. Where a mark-up applies, Shoppers are told "Prices
 *   on Ozi may be higher than in the restaurant" (`markupDisclosureWords`).
 * - A restaurant whose agreed discount is at least `preferredDiscountPercent` (20%) is an Ozi
 *   Preferred Partner: listed first, with a badge, and the commercial reason said where it is
 *   listed (the CMA's rule that a ranking paid for in any way is disclosed).
 *
 * The functions here are pure: same inputs, same outputs, no clock, no I/O, whole pence only.
 */

import {
  assertProductAllowed,
  BasketOverMaximumError,
  carriedGoodsPence,
  type BasketPricing,
  type DeliveryFees,
  type DeliveryPlan,
  type PricedUnitLine,
} from './fees.js';

/** What restaurant pricing reads from config/store.json. */
export interface RestaurantSettings {
  /** The fee in place of delivery from a restaurant with no partner deal (£6.99). */
  readonly feePence: number;
  /** The fee from a partner restaurant, one giving at least `preferredDiscountPercent` (£3.99). */
  readonly partnerFeePence: number;
  /** The fee from a partner restaurant for a Shopper on a monthly plan (£2.99). */
  readonly partnerMemberFeePence: number;
  /** The smallest restaurant order, in dishes at shop prices (£12). */
  readonly minimumOrderPence: number;
  /** An agreed discount of at least this makes a restaurant a Preferred Partner (20%). */
  readonly preferredDiscountPercent: number;
  /** The largest discount staff may record (keeps a typing slip from giving food away). */
  readonly maximumDiscountPercent: number;
  /** The largest mark-up staff may record on a partner's prices (100%). */
  readonly maximumMarkupPercent: number;
}

/** The partner kinds whose orders are restaurant orders: food only, never a shop or a service. */
export function isRestaurantKind(kind: string): boolean {
  return kind === 'food';
}

/** A basket below the smallest restaurant order. It cannot be sent. */
export class RestaurantBelowMinimumError extends Error {
  constructor(
    readonly goodsPence: number,
    readonly minimumPence: number,
  ) {
    super(`A restaurant order of ${goodsPence}p is below the ${minimumPence}p smallest order.`);
    this.name = 'RestaurantBelowMinimumError';
  }
}

function assertPercent(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0 || value >= 100) {
    throw new TypeError(`${label} must be a whole percentage from 0 to 99, received ${value}.`);
  }
}

/**
 * What the Runner pays the restaurant at the counter for this much at shop prices, with the
 * agreed discount taken off, to the nearest penny: £10.00 at 20% is £8.00.
 */
export function counterPricePence(shopPricePence: number, discountPercent: number): number {
  assertPercent(discountPercent, 'A restaurant discount');
  if (!Number.isInteger(shopPricePence) || shopPricePence < 0) {
    throw new TypeError(`A shop price must be whole pence, received ${shopPricePence}.`);
  }
  return Math.round((shopPricePence * (100 - discountPercent)) / 100);
}

/**
 * What the Shopper sees and pays for something at this shop price with this mark-up, to the
 * nearest penny: £10.00 at 50% is £15.00. No mark-up, the shop price.
 */
export function markedUpPricePence(shopPricePence: number, markupPercent: number): number {
  if (!Number.isInteger(markupPercent) || markupPercent < 0 || markupPercent > 1000) {
    throw new TypeError(`A mark-up must be a whole percentage, received ${markupPercent}.`);
  }
  if (!Number.isInteger(shopPricePence) || shopPricePence < 0) {
    throw new TypeError(`A shop price must be whole pence, received ${shopPricePence}.`);
  }
  return Math.round((shopPricePence * (100 + markupPercent)) / 100);
}

/**
 * Where a partner's prices carry a mark-up, what Shoppers are told near them: "Prices on Ozi may
 * be higher than in the restaurant." The name is the assistant's, from config.
 */
export function markupDisclosureWords(assistantName: string, kind: string): string {
  return `Prices on ${assistantName} may be higher than in the ${isRestaurantKind(kind) ? 'restaurant' : 'shop'}.`;
}

/**
 * The shown-price value of what the Runner really paid at the counter, for the Shopper's final
 * bill, from the lines' own figures: paid exactly what was expected, exactly the shown prices
 * agreed to; paid something else (a dish missing, a price changed), that amount scaled up in the
 * same proportion, so the Shopper pays the shown prices and Ozi keeps its agreed share.
 */
export function shownPriceFromCounterPence(
  counterPaidPence: number,
  expected: { readonly shownPence: number; readonly counterPence: number },
): number {
  if (counterPaidPence === expected.counterPence) return expected.shownPence;
  if (expected.counterPence <= 0) return counterPaidPence;
  return Math.round((counterPaidPence * expected.shownPence) / expected.counterPence);
}

/** What Ozi keeps on this much at shop prices: the shop price less the counter price. */
export function restaurantDiscountPence(shopPricePence: number, discountPercent: number): number {
  return shopPricePence - counterPricePence(shopPricePence, discountPercent);
}

/**
 * The shop-price value of what the Runner really paid at the counter, for the Shopper's final
 * bill. Paid exactly what was expected, it is exactly the shop prices agreed to; paid something
 * else (a dish was not available, or a price had changed), it is that amount grossed back up by
 * the discount, so the Shopper always pays shop prices and Ozi's share stays the agreed one.
 */
export function shopPriceFromCounterPence(
  counterPaidPence: number,
  expected: { readonly shopPricePence: number; readonly discountPercent: number },
): number {
  assertPercent(expected.discountPercent, 'A restaurant discount');
  if (counterPaidPence === counterPricePence(expected.shopPricePence, expected.discountPercent)) {
    return expected.shopPricePence;
  }
  if (expected.discountPercent === 0) return counterPaidPence;
  return Math.round((counterPaidPence * 100) / (100 - expected.discountPercent));
}

/** The three restaurant fees, as every function that needs them reads them. */
export type RestaurantFees = Pick<
  RestaurantSettings,
  'feePence' | 'partnerFeePence' | 'partnerMemberFeePence'
>;

/**
 * The restaurant fee (ruling 107): £3.99 from a partner restaurant, £2.99 from one on a monthly
 * plan, and £6.99 from a restaurant with no deal. Never the size, the time or the distance.
 */
export function restaurantFeePence(
  settings: RestaurantFees,
  partner: boolean,
  plan: DeliveryPlan,
): number {
  if (!partner) return settings.feePence;
  return plan === 'payg' ? settings.partnerFeePence : settings.partnerMemberFeePence;
}

/** Whether a restaurant with this agreed discount is an Ozi Preferred Partner. */
export function isPreferredPartner(
  place: { readonly kind: string; readonly discountPercent: number },
  settings: Pick<RestaurantSettings, 'preferredDiscountPercent'>,
): boolean {
  return isRestaurantKind(place.kind) && place.discountPercent >= settings.preferredDiscountPercent;
}

/** "£10" from 1000, "£10.50" from 1050: whole pounds without the pence, as Anthony says it. */
function shortMoney(pence: number, formatMoney: (pence: number) => string): string {
  return formatMoney(pence).replace(/\.00$/, '');
}

/**
 * What the Shopper is told, on the screen and aloud, when a restaurant basket is below the
 * smallest order: "The smallest restaurant order is £10. Please add something more."
 */
export function restaurantMinimumWords(
  settings: Pick<RestaurantSettings, 'minimumOrderPence'>,
  formatMoney: (pence: number) => string,
): string {
  return `The smallest restaurant order is ${shortMoney(settings.minimumOrderPence, formatMoney)}. Please add something more.`;
}

/**
 * What the Shopper is told when a basket has restaurant dishes and other shopping together, or
 * dishes from two restaurants. Each restaurant order goes on its own, with its own Runner.
 */
export const RESTAURANT_MIXED_WORDS =
  'Restaurant dishes go as their own order, from one restaurant at a time, separate from other shopping. Please send the dishes and the rest as separate orders.';

/** The restaurant fee in one plain phrase, for the screens, the terms and Ozi. */
export function restaurantFeeWords(
  settings: RestaurantFees & Pick<RestaurantSettings, 'minimumOrderPence'>,
  formatMoney: (pence: number) => string,
): string {
  return `A restaurant, café or takeaway order costs the dishes at the prices shown, with no item charge, and a flat fee in place of delivery: ${formatMoney(settings.partnerFeePence)} from a partner restaurant (${formatMoney(settings.partnerMemberFeePence)} on a monthly plan), or ${formatMoney(settings.feePence)} from any other. The smallest order is ${shortMoney(settings.minimumOrderPence, formatMoney)} of dishes.`;
}

/**
 * The Preferred Partner disclosure, said next to every list it changes (CMA): "Preferred
 * Partners, who give Ozi a better price, are shown first." The name is the assistant's, from
 * config.
 */
export function preferredRankingWords(assistantName: string): string {
  return `Preferred Partners, who give ${assistantName} a better price, are shown first.`;
}

/**
 * Price a restaurant basket (ruling 107): dishes at the prices shown, no item charge, and the
 * flat fee in place of delivery. Refuses a dish over the most any one product may cost, a basket
 * over the most one order carries, and a basket below the smallest restaurant order.
 */
export function priceRestaurantBasket(
  lines: readonly PricedUnitLine[],
  plan: DeliveryPlan,
  fees: DeliveryFees,
  settings: RestaurantFees & Pick<RestaurantSettings, 'minimumOrderPence'>,
  partner: boolean,
): BasketPricing {
  for (const line of lines) assertProductAllowed(line.shopPricePence, fees);
  const goodsPence = lines.reduce((sum, line) => sum + line.shopPricePence * line.quantity, 0);
  // What the Runner pays at the counter decides the most one order carries (30 October 2026).
  const carriedPence = carriedGoodsPence(lines);
  if (carriedPence > fees.maximumOrderGoodsPence) {
    throw new BasketOverMaximumError(carriedPence, fees.maximumOrderGoodsPence);
  }
  if (goodsPence < settings.minimumOrderPence) {
    throw new RestaurantBelowMinimumError(goodsPence, settings.minimumOrderPence);
  }
  const feePence = restaurantFeePence(settings, partner, plan);
  return {
    goodsPence,
    itemChargesPence: 0,
    feePence,
    allowanceExtraPence: 0,
    totalPence: goodsPence + feePence,
    plan,
  };
}
