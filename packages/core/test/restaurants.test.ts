/**
 * Restaurant, café and takeaway pricing (Anthony, 30 October 2026, re-priced on 1 January 2027,
 * ruling 107): the flat restaurant fee in place of delivery, the smallest restaurant order, the agreed discount for Ozi and what it does
 * to the counter price, Ozi's share, and the Preferred Partner level. Grocery pricing is proved
 * unchanged beside it. The figures are read from the real config/store.json and pinned here.
 */

import { describe, expect, it } from 'vitest';

import { parseStoreConfig } from '../src/config.js';
import {
  BasketOverMaximumError,
  carriedGoodsPence,
  deliveryFeePence,
  priceBasket,
  priceBasketInParts,
  runnerPaymentFor,
} from '../src/fees.js';
import { formatPence } from '../src/money.js';
import { loadStoreConfig } from '../src/node.js';
import {
  counterPricePence,
  isPreferredPartner,
  preferredRankingWords,
  priceRestaurantBasket,
  RestaurantBelowMinimumError,
  restaurantDiscountPence,
  restaurantFeePence,
  restaurantFeeWords,
  restaurantMinimumWords,
  markedUpPricePence,
  markupDisclosureWords,
  shownPriceFromCounterPence,
  shopPriceFromCounterPence,
} from '../src/restaurants.js';
import { RUNNER_PAYMENT_PENCE } from '../src/rules.js';

const config = loadStoreConfig();
const settings = config.restaurants;
const money = (pence: number): string => formatPence(pence, config.store.currencySymbol);

describe('the restaurant figures in config/store.json', () => {
  it('are the figures Anthony ruled: £3.99 from a partner, £6.99 from any other, £12 smallest order', () => {
    expect(settings).toEqual({
      feePence: 699,
      partnerFeePence: 399,
      partnerMemberFeePence: 299,
      minimumOrderPence: 1200,
      preferredDiscountPercent: 20,
      maximumDiscountPercent: 50,
      maximumMarkupPercent: 100,
    });
  });

  /** The live file, with some of the restaurant figures changed. */
  const withRestaurants = (changes: Record<string, unknown>) => {
    const raw = JSON.parse(JSON.stringify(config)) as { restaurants: Record<string, unknown> };
    raw.restaurants = { ...raw.restaurants, ...changes };
    return parseStoreConfig(raw);
  };

  it('always covers the Runner’s five pounds, with the discount where there is one (Rule Two)', () => {
    // The smallest member order from a partner: £2.99 and 20% of £12, £2.40, is £5.39.
    expect(
      settings.partnerMemberFeePence +
        restaurantDiscountPence(settings.minimumOrderPence, settings.preferredDiscountPercent),
    ).toBe(539);
    expect(settings.feePence).toBeGreaterThan(RUNNER_PAYMENT_PENCE);
    expect(() => withRestaurants({ feePence: 500 })).toThrow(/Rule Two/);
    expect(() => withRestaurants({ partnerMemberFeePence: 260 })).toThrow(/Rule Two/);
  });

  it('refuses a partner fee dearer than the plain one, and the figure it replaced', () => {
    expect(() => withRestaurants({ partnerFeePence: 700 })).toThrow(/at most feePence/);
    expect(() => withRestaurants({ partnerMemberFeePence: 400 })).toThrow(
      /at most partnerFeePence/,
    );
    expect(() => withRestaurants({ ozisSharePence: 700 })).toThrow(/is replaced by/);
  });
});

describe('pricing a restaurant order', () => {
  it('charges dishes at the prices shown, no item charge, and £3.99 from a partner', () => {
    // Two £6.50 dishes: £13, and £3.99.
    const dishes = [{ shopPricePence: 650, quantity: 2 }];
    expect(priceRestaurantBasket(dishes, 'payg', config.fees, settings, true)).toEqual({
      goodsPence: 1300,
      itemChargesPence: 0,
      feePence: 399,
      allowanceExtraPence: 0,
      totalPence: 1699,
      plan: 'payg',
    });
    // On any monthly plan, £2.99 from a partner.
    expect(priceRestaurantBasket(dishes, 'membership', config.fees, settings, true).feePence).toBe(
      299,
    );
    expect(priceRestaurantBasket(dishes, 'plus', config.fees, settings, true).feePence).toBe(299);
  });

  it('charges £6.99 from a restaurant with no partner deal, on every plan', () => {
    for (const plan of ['payg', 'membership', 'plus'] as const) {
      expect(restaurantFeePence(settings, false, plan)).toBe(699);
    }
    expect(
      priceRestaurantBasket(
        [{ shopPricePence: 650, quantity: 2 }],
        'payg',
        config.fees,
        settings,
        false,
      ).totalPence,
    ).toBe(1999);
  });

  it('keeps the same flat fee on a big order, while the Runner is paid £7 from £120', () => {
    const big = priceRestaurantBasket(
      [{ shopPricePence: 3000, quantity: 4 }],
      'payg',
      config.fees,
      settings,
      false,
    );
    expect(big.feePence).toBe(699);
    expect(runnerPaymentFor(big.goodsPence, config.fees)).toBe(700);
  });

  it('refuses a basket below £12, and says so plainly', () => {
    const one = (shopPricePence: number) => [{ shopPricePence, quantity: 1 }];
    expect(() => priceRestaurantBasket(one(1199), 'payg', config.fees, settings, true)).toThrow(
      RestaurantBelowMinimumError,
    );
    expect(priceRestaurantBasket(one(1200), 'payg', config.fees, settings, true).goodsPence).toBe(
      1200,
    );
    expect(restaurantMinimumWords(settings, money)).toBe(
      'The smallest restaurant order is £12. Please add something more.',
    );
    expect(restaurantFeeWords(settings, money)).toBe(
      'A restaurant, café or takeaway order costs the dishes at the prices shown, with no item charge, and a flat fee in place of delivery: £3.99 from a partner restaurant (£2.99 on a monthly plan), or £6.99 from any other. The smallest order is £12 of dishes.',
    );
  });

  it('refuses a restaurant basket over what one order carries', () => {
    expect(() =>
      priceRestaurantBasket(
        [{ shopPricePence: 5000, quantity: 4 }],
        'payg',
        config.fees,
        settings,
        true,
      ),
    ).toThrow(BasketOverMaximumError);
  });

  it('prices groceries apart, with their item charge and delivery', () => {
    // £25 of groceries on pay as you go: £6.99 delivery (ruling 107).
    expect(deliveryFeePence(2500, 'payg', config.fees)).toBe(699);
    expect(priceBasket([{ shopPricePence: 469, quantity: 1 }], 'payg', config.fees)).toEqual({
      goodsPence: 469,
      itemChargesPence: 50,
      feePence: 699,
      allowanceExtraPence: 0,
      totalPence: 1218,
      plan: 'payg',
    });
  });
});

describe('the agreed discount', () => {
  it('takes the discount off what the Runner pays at the counter: £10 at 20% is £8', () => {
    expect(counterPricePence(1000, 20)).toBe(800);
    expect(counterPricePence(1000, 0)).toBe(1000);
    expect(counterPricePence(1299, 15)).toBe(1104);
    expect(restaurantDiscountPence(1000, 20)).toBe(200);
    expect(() => counterPricePence(1000, 100)).toThrow(TypeError);
  });

  it('turns what was paid at the counter back into shop prices for the Shopper', () => {
    // Paid exactly what was expected: exactly the shop prices agreed to.
    expect(shopPriceFromCounterPence(802, { shopPricePence: 1002, discountPercent: 20 })).toBe(
      1002,
    );
    // A dish missing: the shop-price value of what was really paid.
    expect(shopPriceFromCounterPence(400, { shopPricePence: 1000, discountPercent: 20 })).toBe(500);
    expect(shopPriceFromCounterPence(700, { shopPricePence: 1000, discountPercent: 0 })).toBe(700);
  });
});

describe('the agreed mark-up (Anthony, 30 October 2026)', () => {
  it('turns a £10 dish into £15 at 50%, and leaves it alone at 0%', () => {
    expect(markedUpPricePence(1000, 50)).toBe(1500);
    expect(markedUpPricePence(1000, 0)).toBe(1000);
    expect(markedUpPricePence(333, 50)).toBe(500);
    expect(() => markedUpPricePence(1000, -1)).toThrow(TypeError);
    expect(settings.maximumMarkupPercent).toBe(100);
  });

  it('prices the dish shown with its mark-up, then the fee', () => {
    // £10 at 50%: £15 shown, no item charge, fee £3.99.
    const shown = markedUpPricePence(1000, 50);
    const pricing = priceRestaurantBasket(
      [{ shopPricePence: shown, quantity: 1 }],
      'payg',
      config.fees,
      settings,
      true,
    );
    expect(pricing).toMatchObject({
      goodsPence: 1500,
      itemChargesPence: 0,
      feePence: 399,
      totalPence: 1899,
    });
    // The Runner pays the counter price: £10 less 20%, £8. Ozi keeps £5 + £2.
    expect(counterPricePence(1000, 20)).toBe(800);
  });

  it('bills the shown prices from the counter amount the Runner paid', () => {
    expect(shownPriceFromCounterPence(800, { shownPence: 1500, counterPence: 800 })).toBe(1500);
    // Half the order missing: half the counter, half the shown prices.
    expect(shownPriceFromCounterPence(400, { shownPence: 1500, counterPence: 800 })).toBe(750);
    expect(shownPriceFromCounterPence(400, { shownPence: 0, counterPence: 0 })).toBe(400);
  });

  it('tells Shoppers prices may be higher, for a restaurant and for a shop', () => {
    expect(markupDisclosureWords('Ozi', 'food')).toBe(
      'Prices on Ozi may be higher than in the restaurant.',
    );
    expect(markupDisclosureWords('Ozi', 'shop')).toBe(
      'Prices on Ozi may be higher than in the shop.',
    );
  });
});

describe('Ozi Preferred Partner', () => {
  it('is a restaurant with an agreed discount of at least 20%, never a shop', () => {
    expect(isPreferredPartner({ kind: 'food', discountPercent: 20 }, settings)).toBe(true);
    expect(isPreferredPartner({ kind: 'food', discountPercent: 19 }, settings)).toBe(false);
    expect(isPreferredPartner({ kind: 'shop', discountPercent: 30 }, settings)).toBe(false);
  });

  it('says plainly that the ranking is commercial', () => {
    expect(preferredRankingWords(config.assistantName)).toBe(
      'Preferred Partners, who give Ozi a better price, are shown first.',
    );
  });
});

describe('thresholds on what the Runner pays at the till (30 October 2026)', () => {
  it('pays the large-order Runner pay on the counter amount, not the marked-up price', () => {
    // £37.50 shown, £25 at the counter, four of them: £150 shown, £100 at the counter.
    const marked = [{ shopPricePence: 3750, quantity: 4, counterPricePence: 2500 }];
    expect(carriedGoodsPence(marked)).toBe(10_000);
    expect(runnerPaymentFor(carriedGoodsPence(marked), config.fees)).toBe(500);
    // £37.50 shown, £30 at the counter: £120 at the counter, and the £7 Runner pay.
    const big = [{ shopPricePence: 3750, quantity: 4, counterPricePence: 3000 }];
    expect(runnerPaymentFor(carriedGoodsPence(big), config.fees)).toBe(700);
  });

  it('counts the most one order carries on the counter amount', () => {
    // £50 shown, £40 at the counter: three is £120 carried (accepted), four £160 (refused).
    const line = (quantity: number) => [
      { shopPricePence: 5000, quantity, counterPricePence: 4000 },
    ];
    expect(priceRestaurantBasket(line(3), 'payg', config.fees, settings, true).goodsPence).toBe(
      15_000,
    );
    expect(() => priceRestaurantBasket(line(4), 'payg', config.fees, settings, true)).toThrow(
      BasketOverMaximumError,
    );
    // Groceries the same: £180 shown, £120 at the till, one order.
    expect(
      priceBasket(
        [{ shopPricePence: 6000, quantity: 3, counterPricePence: 4000 }],
        'payg',
        config.fees,
      ).goodsPence,
    ).toBe(18_000);
    expect(() => deliveryFeePence(18_000, 'payg', config.fees)).toThrow(BasketOverMaximumError);
    expect(deliveryFeePence(18_000, 'payg', config.fees, 12_000)).toBe(999);
    const parts = priceBasketInParts(
      [{ key: 'a', unitPricePence: 6000, quantity: 3, counterPricePence: 4000 }],
      'payg',
      config.fees,
    );
    expect(parts.parts).toHaveLength(1);
    // Groceries with no partner terms are unchanged: £180 is two orders.
    expect(
      priceBasketInParts([{ key: 'a', unitPricePence: 6000, quantity: 3 }], 'payg', config.fees)
        .parts,
    ).toHaveLength(2);
  });
});
