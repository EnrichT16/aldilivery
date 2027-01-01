/**
 * The smallest grocery or shop order (Anthony, 1 January 2027, ruling 107): £20 on the prices the
 * Shopper sees, item charges in and delivery out. Said while there is time to add something, and
 * refused wherever an order is sent or a regular one is set up, with nothing charged. Every other
 * test file runs with it off (test/helpers.ts); this one runs as config/store.json has it.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { twilioSignature } from '../src/lib/twilio-voice.js';
import { sweepSets } from '../src/services/set-runner.js';
import {
  buildTestApp,
  seedCatalogue,
  signUpShopper,
  type SignedInShopper,
  type TestHarness,
} from './helpers.js';

const ORIGIN = 'https://ozi.example.test';
const TOKEN = 'twilio-auth-token-for-tests';
const TOO_SMALL =
  'The smallest order is £20 of shopping, before delivery. Yours is £19.25, so please add £0.75 more.';

let harness: TestHarness;
let shopper: SignedInShopper;
let milk: string;

beforeEach(async () => {
  harness = await buildTestApp(new Date('2027-01-01T10:00:00.000Z'), {
    minimumOrder: true,
    sendText: async () => {},
    env: { primaryOrigin: ORIGIN, twilioAuthToken: TOKEN },
  });
  milk = (await seedCatalogue(harness.repository)).milk;
  shopper = await signUpShopper(harness, { displayName: 'Margaret Ade' });
});

afterEach(async () => {
  await harness.close();
});

function post(url: string, payload: object) {
  return harness.app.inject({ method: 'POST', url, headers: shopper.authHeader, payload });
}

/** Pints of milk: £1.25 at the shop and 50p of item charge, £1.75 each as shown. */
const pints = (quantity: number) => [{ catalogueItemId: milk, quantity }];

function send(quantity: number, agreedTotalPence: number) {
  return post('/orders', {
    lines: pints(quantity),
    deliveryAddress: '12 Example Street, Gillingham ME7 1AA',
    paymentMethodId: shopper.paymentMethodId,
    confirmation: {
      confirmed: true,
      addressConfirmed: true,
      channel: 'button',
      statement: 'Send my order and pay.',
      agreedTotalPence,
    },
  });
}

function weekly(quantity: number) {
  return post('/sets', {
    name: 'Weekly shop',
    deliveryAddress: '12 Example Street',
    frequency: 'weekly',
    dayOfWeek: 3,
    timeOfDay: '09:00',
    lines: pints(quantity),
    paymentMethodId: shopper.paymentMethodId,
    autoSend: {
      confirmed: true,
      statement: 'Send this order by itself and take the payment from my saved card.',
    },
  });
}

const paymentsTaken = () =>
  harness.payments.calls.filter(
    (call) => call.kind === 'payment_intent' || call.kind === 'saved_card_charge',
  );

describe('the £20 smallest grocery order', () => {
  it('is said with the price, and how much more to add, and not once it is reached', async () => {
    const small = (await post('/basket/price', { lines: pints(11) })).json();
    expect(small.minimumWords).toBe(TOO_SMALL);
    // The price itself is still told.
    expect(small).toMatchObject({ goodsEstimatePence: 1375, itemChargesPence: 550, feePence: 699 });
    const enough = (await post('/basket/price', { lines: pints(12) })).json();
    expect(enough).toMatchObject({ goodsEstimatePence: 1500, itemChargesPence: 600 });
    expect(enough.minimumWords).toBeNull();
  });

  it('cannot be sent below it, and nothing is charged; at it, the order goes', async () => {
    const refused = await send(11, 1375 + 550 + 699);
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error).toMatchObject({
      code: 'order_minimum',
      message: TOO_SMALL,
      details: { shoppingPence: 1925, minimumPence: 2000 },
    });
    expect(paymentsTaken()).toEqual([]);
    expect(await harness.repository.orders.listForShopper(shopper.shopperId)).toEqual([]);

    const sent = await send(12, 1500 + 600 + 699);
    expect(sent.statusCode, sent.body).toBe(201);
    expect(paymentsTaken()).toHaveLength(1);
  });

  it('is asked of a new regular order; one set up before the rule is never stopped', async () => {
    const refused = await weekly(2);
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.code).toBe('order_minimum');

    expect((await weekly(12)).statusCode).toBe(201);
    const allowed = (await harness.repository.sets.listForShopper(shopper.shopperId))[0]!;
    // The same, for two pints, as one set up when there was no smallest order.
    const { id: _id, items, createdAt: _made, updatedAt: _changed, ...rest } = allowed;
    const set = await harness.repository.sets.create({
      ...rest,
      name: 'Just milk',
      items: items.map((item) => ({
        name: item.name,
        estimatedPricePence: item.estimatedPricePence,
        catalogueItemId: item.catalogueItemId,
        quantity: 2,
      })),
    });
    await harness.repository.sets.update(allowed.id, { active: false });
    const fires = (await harness.repository.sets.findById(set.id))!.nextFireAt;
    harness.setNow(new Date(fires.getTime() - 31 * 60_000));
    await sweepSets(harness.app.ctx, harness.app.log);
    harness.setNow(new Date(fires.getTime() + 30_000));
    await sweepSets(harness.app.ctx, harness.app.log);
    const [order] = await harness.repository.orders.listForShopper(shopper.shopperId);
    expect(order).toMatchObject({ status: 'paid', goodsEstimatePence: 250 });
  });

  it('is said on the telephone, and the caller goes back to add more', async () => {
    await harness.repository.shoppers.update(shopper.shopperId, {
      deliveryAddress: '1 High Street, London',
    });
    const twilio = async (path: string, params: Record<string, string>) =>
      (
        await harness.app.inject({
          method: 'POST',
          url: path,
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'x-twilio-signature': twilioSignature(TOKEN, `${ORIGIN}${path}`, params),
          },
          payload: new URLSearchParams(params).toString(),
        })
      ).body;
    const next = (twiml: string) =>
      (/action="([^"]+)"/.exec(twiml)?.[1] ?? '').replace(/&amp;/g, '&').replace(ORIGIN, '');
    const call = { CallSid: 'CA107', From: '+447700900001', Direction: 'inbound' };
    const hello = await twilio('/api/webhooks/twilio/voice', call);
    const added = await twilio(next(hello), { ...call, SpeechResult: 'Two milk please' });
    const answer = await twilio(next(added), { ...call, SpeechResult: "That's everything." });
    expect(answer).toContain('The smallest order is £20 of shopping, before delivery.');
    expect(answer).toContain('Anything else?');
    expect(answer).not.toContain('Shall I send it?');
    expect(paymentsTaken()).toEqual([]);
  });

  it('never applies to a restaurant, which has its own £12 smallest order', async () => {
    const shop = await harness.repository.partnerShops.create({
      name: 'Mama Joy',
      address: '1 High Street, Gillingham',
      telephone: '',
      about: 'Jollof rice.',
      monthlyPence: 0,
      kind: 'food',
      status: 'approved',
      postcode: 'ME7 1AA',
      agreedDiscountPercent: 20,
      approvedAt: harness.now(),
    });
    const dish = async (pricePence: number) => {
      const product = await harness.repository.partnerProducts.create({
        partnerShopId: shop.id,
        name: 'Jollof rice',
        pricePence,
        tags: '',
        expiresOn: null,
        photo: null,
        photoType: null,
      });
      return harness.repository.catalogue.create({
        name: 'Jollof rice',
        category: 'From Mama Joy',
        estimatedPricePence: pricePence,
        source: 'partner_feed',
        externalRef: `partner:${product.id}`,
      });
    };
    const twelve = await post('/basket/price', {
      lines: [{ catalogueItemId: (await dish(1200)).id, quantity: 1 }],
    });
    expect(twelve.json()).toMatchObject({ minimumWords: null, feePence: 399, totalPence: 1599 });
    const under = await post('/basket/price', {
      lines: [{ catalogueItemId: (await dish(1199)).id, quantity: 1 }],
    });
    expect(under.json().error.code).toBe('restaurant_minimum');
  });
});
