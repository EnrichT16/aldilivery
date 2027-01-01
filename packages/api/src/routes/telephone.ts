/**
 * Ordering by telephone, answered by Ozi (rulings 28, 29 and 45).
 *
 * The Twilio number rings here. Ozi greets the caller and finds their account by the number
 * they rang from:
 *
 * - **Known, with a card and a home address:** Ozi asks what they would like, adds each thing,
 *   asks "anything else?", and when they say that is everything, reads the whole order back
 *   slowly with the shopping, the delivery fee and the total, the card, and the home address.
 *   Only after a yes is the order sent, through exactly the same checks as an order in the app
 *   (a spoken yes, the voice spending ceiling, home address only, the saved card).
 * - **Known, but no card or address yet:** a card is never spoken to Ozi (ruling 29). Ozi
 *   texts a link so they, or someone they trust, add it once on the website.
 * - **Not known:** Ozi asks to keep their number for the call, giving the reason first ("just
 *   in case this call gets cut off, I'll call you back"), asks their name, and texts them the
 *   link to open an account. No account is made from a phone call alone, because the number a
 *   call shows can be faked.
 *
 * If the call is cut off in the middle, and they agreed, Ozi rings them back once and carries
 * on where they were. Every request must carry Twilio's signature, or it is refused.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import {
  checkSchedule,
  dayWords,
  displayPricePence,
  parseSpokenSchedule,
  scheduleAgreementWords,
  overOneRunnerWords,
  formatPence,
  parseQuantity,
  parseYesNo,
  productAllowed,
  splitItems,
  wantsToStop,
  runnerPaymentFor,
} from '@aldilivery/core';

import type { CatalogueItem, Shopper } from '../domain.js';
import { isUkMobile, ukPhone } from '../lib/phone.js';
import { signSession, suggestHandle } from '../lib/tokens.js';
import {
  ask,
  escapeXml,
  goodbye,
  openState,
  say,
  sealState,
  signedByTwilio,
  type CallState,
} from '../lib/twilio-voice.js';
import { itemWords } from '../lib/language-model.js';
import { remember, spokenIn, type Brain, type Outcome } from '../lib/ozi-memory.js';
import { phraseReply } from '../lib/phrases.js';
import { modelTurnsOf, recentTurns } from '../lib/ozi-conversation.js';
import { PHONE_TOOL_NAMES } from '../lib/ozi-talk.js';
import {
  carriedPence,
  orderItemFor,
  priceLinesInParts,
  assertMinimumOrder,
  restaurantsOf,
} from '../services/basket.js';
import { recordCheckoutViewed } from '../lib/analytics.js';
import { MinimumOrderError, RestaurantMinimumError, RestaurantMixedError } from '../errors.js';
import { middayOf, scheduleFields } from '../services/scheduled.js';
import { suggestItem } from '../services/suggest.js';
import { liveBook } from './ozi.js';
import {
  allowanceFor,
  CANCEL_PLAN,
  cancelPlanFor,
  deliveryPlanFor,
  freeMonthEnd,
} from '../services/plans.js';
import { answerByText } from '../services/questions.js';
import { noteWarned, orderAreaState, runnerInviteLink } from '../services/areas.js';
import { skipByText } from '../services/set-runner.js';

/** A conversation is allowed this long, from its last step, before it must start again. */
const STATE_MINUTES = 30;
/** Calls remembered, to ring back if cut off, for this long. */
const REMEMBER_MS = 60 * 60 * 1000;

const DONE =
  /\b(that'?s (it|all|everything)|that is (it|all|everything)|nothing else|no more|i'?m done|finished|no thanks?|no thank you|^no$)\b/i;
const REMOVE = /^\s*(please\s+)?(take off|remove|take away|cancel|no)\s+(the\s+)?(.+)$/i;
/** "Can I speak to a person", "a human", "the team", "operator" (ruling 51). */
const PERSON =
  /\b(speak|talk|put me through)\b.*\b(person|human|someone|somebody|team|staff|agent|operator|manager)\b|^\s*(a\s+)?(real\s+)?(person|human|operator|agent)\s*$/i;
const REPEAT = /\b(repeat|say (that|it) again|come again|pardon|what did you say)\b/i;
/** "Send the link", "text me the link": the referral link for a driver (30 October 2026). */
const SEND_LINK = /\b(send|text)\b.*\blink\b/i;

interface Remembered {
  phone: string;
  sealed: string | null;
  finished: boolean;
  calledBack: boolean;
  at: number;
  /** How many turns of the conversation have been kept in Ozi's memory (ruling 68). */
  turns?: number;
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Which part of Ozi answered this turn of a call, and how it went, for Ozi's memory. */
    oziNote?: {
      brain: Brain;
      outcome: Outcome;
      /** The exact model, when it answered, and who was calling (31 October 2026). */
      model?: string | null;
      accountKind?: 'shopper' | 'visitor';
    };
  }
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

function listWords(parts: string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** The thing asked for, without how many: "two pints of milk" → "milk". */
function thingAskedFor(phrase: string): string {
  return phrase
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(
      /\b(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|couple|pair|of|some|please|packs?|packets?|bottles?|pints?|loaf|loaves|tins?|cans?|bags?|boxes|box|jars?|cartons?)\b/g,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

/** The best match: the name itself, then a name starting with it, then a whole word. */
function bestMatch(items: CatalogueItem[], wanted: string): CatalogueItem | null {
  const score = (item: CatalogueItem): number => {
    const name = item.name.toLowerCase();
    if (name === wanted) return 0;
    if (name.startsWith(wanted)) return 1;
    if (new RegExp(`\\b${wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(name)) return 2;
    return 3;
  };
  return [...items].sort((a, b) => score(a) - score(b))[0] ?? null;
}

export async function registerTelephoneRoutes(app: FastifyInstance): Promise<void> {
  const { env, repository, config, now } = app.ctx;
  const symbol = config.store.currencySymbol;
  const money = (pence: number): string => formatPence(pence, symbol);
  const calls = new Map<string, Remembered>();

  const base = (): string => `${env.primaryOrigin ?? ''}/api/webhooks/twilio`;

  /** Said once at the start, when there is a person to put callers through to. */
  function personHint(): string {
    return env.humanLinePhone
      ? ' To speak to a person instead, say person, or press 0, at any time.'
      : '';
  }

  /**
   * Put the caller through to a person (ruling 51): the same number, a different purpose.
   * Our own number shows on the person's phone; if nobody answers, the owner is texted so
   * someone rings back.
   */
  function toPerson(sid: string, ourNumber: string): string {
    finish(sid);
    const callerId = env.twilioVoiceFrom ?? ourNumber;
    return (
      '<Response>' +
      say('Putting you through to our team now. One moment, please.') +
      `<Dial callerId="${escapeXml(callerId)}" timeout="25" method="POST" action="${escapeXml(`${base()}/after-person`)}">` +
      `<Number>${escapeXml(env.humanLinePhone ?? '')}</Number></Dial>` +
      '</Response>'
    );
  }

  function forget(): void {
    const cutOff = now().getTime() - REMEMBER_MS;
    for (const [sid, call] of calls) if (call.at < cutOff) calls.delete(sid);
  }

  /** Refuses anything Twilio did not sign. The address may arrive with or without `/api`. */
  function verified(request: FastifyRequest): Record<string, string> | null {
    const token = env.twilioAuthToken;
    const origin = env.primaryOrigin;
    if (!token || !origin) return null;
    const params = Object.fromEntries(
      Object.entries((request.body ?? {}) as Record<string, unknown>).map(([k, v]) => [
        k,
        String(v),
      ]),
    );
    const path = request.url;
    const urls = path.startsWith('/api/')
      ? [`${origin}${path}`, `${origin}${path.slice(4)}`]
      : [`${origin}${path}`, `${origin}/api${path}`];
    const signature = request.headers['x-twilio-signature'];
    const given = Array.isArray(signature) ? signature[0] : signature;
    return signedByTwilio(token, urls, params, given) ? params : null;
  }

  /**
   * Every answer on the line is also a line in Ozi's memory (ruling 68): what the caller said
   * (or pressed), what Ozi said back, and which part of Ozi decided. The call's id, not the
   * number, names the conversation, and the recorder blanks anything that looks like one.
   */
  function reply(response: FastifyReply, twiml: string): FastifyReply {
    const request = response.request;
    const params = (request.body ?? {}) as Record<string, unknown>;
    const sid = typeof params['CallSid'] === 'string' ? params['CallSid'] : '';
    if (sid !== '') {
      const remembered = calls.get(sid);
      const turn = remembered ? (remembered.turns = (remembered.turns ?? 0) + 1) - 1 : 0;
      const speech = typeof params['SpeechResult'] === 'string' ? params['SpeechResult'] : '';
      const digits = typeof params['Digits'] === 'string' ? params['Digits'] : '';
      const note = request.oziNote;
      void remember(
        app.ctx,
        {
          channel: 'phone',
          account: 'shopper',
          conversation: sid,
          turn,
          heard: speech !== '' ? speech : digits !== '' ? `pressed ${digits}` : '',
          said: spokenIn(twiml),
          brain: note?.brain ?? 'flow',
          outcome: note?.outcome ?? (twiml.includes('<Hangup/>') ? 'ended' : 'asked'),
          model: note?.model ?? null,
          accountKind: note?.accountKind ?? null,
        },
        request.log,
      );
    }
    return response.type('text/xml; charset=utf-8').send(twiml);
  }

  function refused(response: FastifyReply): FastifyReply {
    return response.status(403).type('text/plain').send('Not signed by Twilio.');
  }

  function next(state: Omit<CallState, 'expiresAt'>, sid: string): string {
    const sealed = sealState(
      { ...state, expiresAt: Math.floor(now().getTime() / 1000) + STATE_MINUTES * 60 },
      env.authTokenSecret,
    );
    const remembered = calls.get(sid);
    if (remembered) {
      remembered.sealed = sealed;
      remembered.at = now().getTime();
    }
    return `${base()}/voice/step?s=${encodeURIComponent(sealed)}`;
  }

  function finish(sid: string): void {
    const remembered = calls.get(sid);
    if (remembered) remembered.finished = true;
  }

  async function textLink(phone: string, name: string | null): Promise<boolean> {
    if (!app.ctx.sendText || !isUkMobile(phone)) return false;
    const site = env.primaryOrigin ?? '';
    const hello = name ? `Hello ${firstName(name)}. ` : '';
    await app.ctx
      .sendText(
        phone,
        `${hello}${config.productName}: to order by phone, add your card and home address once, here: ${site}/sign-up . You or someone you trust can do it. Then ring us and ${config.assistantName} will take your order. We will never ask for your card on a call.`,
      )
      .catch((failure: unknown) => {
        app.log.warn({ err: failure }, 'The sign-up link could not be texted.');
      });
    return true;
  }

  /** A link can be texted: a mobile, texts switched on, and our own address known. */
  function canLink(phone: string): boolean {
    return Boolean(app.ctx.sendText && env.primaryOrigin && isUkMobile(phone));
  }

  const OFFER =
    "A card is never given to me on a call. But I can take your order now, and text you a secure link from our payment company to pay and give your delivery address. You don't need an account. Would you like to order now? Say yes or no.";

  /**
   * What is in the basket, in words, and what it comes to, at the caller's own delivery price
   * (their plan, or pay as you go for somebody with no account yet).
   */
  async function readBack(
    lines: Array<[string, number]>,
    shopperId?: string,
    /** Booked for a later day (ruling 78): it counts in the month it is delivered in. */
    deliveryDay?: string,
    /**
     * Priced as the order it will be (Anthony, 30 October 2026): a restaurant's dishes with the
     * restaurant fee and its smallest order, refused when mixed with other shopping. Left false
     * where only the words are wanted.
     */
    asOrder = false,
  ) {
    const items = await repository.catalogue.findManyByIds(lines.map(([id]) => id));
    const shopper = shopperId ? await repository.shoppers.findById(shopperId) : null;
    // The monthly allowance (ruling 73): this order counts as the caller's next this month, and
    // any extra delivery charge is said before the yes, as on the screen.
    const allowance = shopper
      ? await allowanceFor(app.ctx, shopper, now(), deliveryDay ? middayOf(deliveryDay) : now())
      : null;
    // Priced as linked orders when over one order (ruling 61), so a big basket is explained
    // rather than refused with an error.
    const priced = priceLinesInParts(
      lines.map(([catalogueItemId, quantity]) => ({ catalogueItemId, quantity })),
      items,
      config.fees,
      shopper ? await deliveryPlanFor(app.ctx, shopper, now()) : 'payg',
      allowance?.extraPence ?? 0,
      asOrder ? await restaurantsOf(app.ctx, items) : undefined,
    );
    if (asOrder) assertMinimumOrder(priced, config);
    const words = listWords(priced.lines.map((line) => `${line.quantity} ${line.name}`));
    return {
      priced,
      words,
      allowanceWords: priced.restaurant
        ? null
        : (allowance?.wordsFor(priced.allowanceExtraPence) ?? null),
    };
  }

  /**
   * The read-back for the yes, as the order it will be. A restaurant basket below the smallest
   * order, or dishes with other shopping, is said plainly and the caller goes back to the list.
   */
  async function readBackForYes(
    state: CallState,
    sid: string,
    shopperId?: string,
    deliveryDay?: string,
  ): Promise<{ said: string } | Awaited<ReturnType<typeof readBack>>> {
    try {
      return await readBack(state.lines, shopperId, deliveryDay, true);
    } catch (failure) {
      if (
        failure instanceof MinimumOrderError ||
        failure instanceof RestaurantMinimumError ||
        failure instanceof RestaurantMixedError
      ) {
        return {
          said: ask(
            `${failure.message} Anything else? When you have everything, say: that's everything.`,
            next({ ...state, step: 'items', quiet: 0 }, sid),
          ),
        };
      }
      throw failure;
    }
  }

  /** A caller we know heard the total: a checkout viewed, by telephone (checkout insights). */
  function phoneCheckoutViewed(
    state: CallState,
    shopper: Shopper | null,
    priced: Awaited<ReturnType<typeof readBack>>['priced'],
  ): void {
    if (!shopper) return;
    void recordCheckoutViewed(app.ctx, {
      shopperId: shopper.id,
      goodsPence: priced.goodsPence,
      itemChargesPence: priced.itemChargesPence,
      feePence: priced.feePence + priced.allowanceExtraPence,
      totalPence: priced.totalPence,
      restaurant: priced.restaurant !== null,
      area: shopper.deliveryAddress,
      noRunnerWarning: Boolean(state.areaWarned),
      channel: 'phone',
    });
  }

  /**
   * The cost, read aloud: the shopping with its item charges included (prices are always said
   * with them in, ruling 58), then delivery, then any extra delivery charge for the monthly
   * allowance with the reason for it (ruling 73), then the total.
   */
  function costWords(
    priced: {
      goodsPence: number;
      itemChargesPence: number;
      feePence: number;
      allowanceExtraPence: number;
      totalPence: number;
      restaurant?: unknown;
    },
    allowanceWords: string | null = null,
  ): string {
    if (priced.restaurant) {
      return `The dishes come to about ${money(priced.goodsPence + priced.itemChargesPence)}. The restaurant fee is ${money(priced.feePence)}, in place of delivery. So the total is about ${money(priced.totalPence)}`;
    }
    const extra =
      priced.allowanceExtraPence > 0
        ? ` ${allowanceWords ?? `There is an extra delivery charge of ${money(priced.allowanceExtraPence)}.`}`
        : allowanceWords
          ? ` ${allowanceWords}`
          : '';
    return `The shopping comes to about ${money(priced.goodsPence + priced.itemChargesPence)}, with the item charges included. Delivery is ${money(priced.feePence)}.${extra} So the total is about ${money(priced.totalPence)}`;
  }

  /** The order so far, then "anything else?". */
  function more(state: Omit<CallState, 'expiresAt'>, sid: string, opening: string): string {
    return ask(
      `${opening} Anything else? When you have everything, say: that's everything.`,
      next({ ...state, step: 'items', quiet: 0 }, sid),
    );
  }

  /**
   * Each thing asked for, looked up in the catalogue and put on the lines: what was added
   * (with its price, item charge included), what could not be found, and what costs too much.
   */
  async function addAsked(
    asked: string[],
    before: Array<[string, number]>,
  ): Promise<{
    added: string[];
    missing: string[];
    tooDear: string[];
    lines: Array<[string, number]>;
    /** What the language model said about things not in the list. */
    said: string[];
    /** Things added at a typical price because they were not in the list yet. */
    estimated: string[];
  }> {
    const said: string[] = [];
    const estimated: string[] = [];
    const added: string[] = [];
    const missing: string[] = [];
    const tooDear: string[] = [];
    const lines = [...before];
    for (const phrase of asked) {
      const wanted = thingAskedFor(phrase);
      if (wanted === '') continue;
      const quantity = parseQuantity(phrase) ?? 1;
      let found = await repository.catalogue.search(wanted, {
        includeAgeRestricted: false,
        limit: 20,
      });
      if (found.length === 0 && wanted.endsWith('s')) {
        found = await repository.catalogue.search(wanted.slice(0, -1), {
          includeAgeRestricted: false,
          limit: 20,
        });
      }
      let item = bestMatch(found, wanted);
      if (!item) {
        // Not in the list: never simply left out (19 October 2026). The language model says
        // what it is, and a shelf item is added at a typical price.
        const suggestion = await suggestItem(app.ctx, wanted, 'phone');
        if (suggestion.outcome === 'added' || suggestion.outcome === 'found') {
          item = suggestion.item;
          if (suggestion.outcome === 'added') estimated.push(item.name);
        } else {
          if (suggestion.outcome === 'shops' || suggestion.outcome === 'refused') {
            said.push(suggestion.reply);
          } else {
            missing.push(wanted);
          }
          continue;
        }
      }
      // No single product over the most one product may cost (ruling 58).
      if (!productAllowed(item.estimatedPricePence, config.fees)) {
        tooDear.push(item.name);
        continue;
      }
      const existing = lines.findIndex(([id]) => id === item.id);
      if (existing >= 0) lines[existing] = [item.id, Math.min(99, lines[existing]![1] + quantity)];
      else lines.push([item.id, quantity]);
      // The price said includes the item charge, as every price shown or said does.
      added.push(`${quantity} ${item.name}, about ${money((await priceSaid(item)) * quantity)}`);
    }
    return { added, missing, tooDear, lines, said, estimated };
  }

  /** The price said for one: with its item charge, or a dish's own price (ruling 107). */
  async function priceSaid(item: CatalogueItem): Promise<number> {
    return (await restaurantsOf(app.ctx, [item])).of.has(item.id)
      ? item.estimatedPricePence
      : displayPricePence(item.estimatedPricePence, config.fees);
  }

  /**
   * One turn of the real conversation on the telephone (13 November 2026). The caller's words go
   * to the model everybody's app uses, with what it remembers of this call and four tools: look
   * in the shop, put things in this call's basket, change it, and hand over to the read-back.
   * Twilio waits about fifteen seconds for an answer, so the turn has eleven. Null when the
   * model could not answer.
   */
  async function talkOnTheLine(
    state: CallState,
    sid: string,
    heard: string,
    request: FastifyRequest,
  ): Promise<string | null> {
    const brain = app.ctx.brain;
    if (!brain?.talk) return null;
    const caller = state.shopperId ? await repository.shoppers.findById(state.shopperId) : null;
    const accountKind = caller ? ('shopper' as const) : ('visitor' as const);
    if (
      !modelTurnsOf(app.ctx).take(
        caller ? `shopper:${caller.id}` : `call:${sid}`,
        config.ozi.maxModelTurnsPerDay,
        now(),
      )
    )
      return null;
    let lines = [...state.lines];
    let checkout = false;
    const basketWords = async (): Promise<string> => {
      if (lines.length === 0) return 'Their basket on this call is empty.';
      const items = await repository.catalogue.findManyByIds(lines.map(([id]) => id));
      const dishes = (await restaurantsOf(app.ctx, items)).of;
      const shown = (item: CatalogueItem): number =>
        dishes.has(item.id)
          ? item.estimatedPricePence
          : displayPricePence(item.estimatedPricePence, config.fees);
      return `Their basket on this call: ${lines
        .map(([id, quantity]) => {
          const item = items.find((row) => row.id === id);
          return item
            ? `${quantity} x ${item.name} (id ${id}, about ${money(shown(item))} each)`
            : `${quantity} x something (id ${id})`;
        })
        .join('; ')}.`;
    };
    const run = async (name: string, raw: unknown): Promise<{ result: unknown }> => {
      const input = (raw ?? {}) as Record<string, unknown>;
      switch (name) {
        case 'search_shop': {
          const query = String(input['query'] ?? '')
            .trim()
            .slice(0, 80);
          if (query === '') return { result: { found: 0 } };
          // Never true. Rule Six.
          const found = await repository.catalogue.search(query, {
            includeAgeRestricted: false,
            limit: 8,
          });
          const dishes = (await restaurantsOf(app.ctx, found)).of;
          return {
            result: {
              found: found.length,
              products: found.map((item) => ({
                id: item.id,
                name: item.name,
                category: item.category,
                price_pence_with_item_charge: dishes.has(item.id)
                  ? item.estimatedPricePence
                  : displayPricePence(item.estimatedPricePence, config.fees),
              })),
              note:
                found.length === 0
                  ? 'Nothing in the shop matches those words. Try plainer words once; if there is still nothing, say so and offer the nearest thing.'
                  : 'Prices are estimates and already include the item charge; they pay what the till says. Delivery is added at the read-back.',
            },
          };
        }
        case 'add_to_basket': {
          const asked = Array.isArray(input['items']) ? (input['items'] as unknown[]) : [];
          const wanted = asked
            .map((one) => one as { product_id?: unknown; quantity?: unknown })
            .filter((one) => typeof one.product_id === 'string')
            .slice(0, 20);
          const found = await repository.catalogue.findManyByIds(
            wanted.map((one) => String(one.product_id)),
          );
          const added: string[] = [];
          const refused: string[] = [];
          for (const one of wanted) {
            const item = found.find((row) => row.id === one.product_id);
            // Rule Six again, whatever id was given; and no single product over the most one
            // product may cost (ruling 58).
            if (
              !item ||
              item.ageRestricted ||
              !productAllowed(item.estimatedPricePence, config.fees)
            ) {
              refused.push(String(one.product_id));
              continue;
            }
            const quantity = Math.min(99, Math.max(1, Math.round(Number(one.quantity) || 1)));
            const at = lines.findIndex(([id]) => id === item.id);
            if (at >= 0) lines[at] = [item.id, Math.min(99, lines[at]![1] + quantity)];
            else lines.push([item.id, quantity]);
            added.push(`${quantity} x ${item.name}`);
          }
          return {
            result: {
              added,
              could_not_add: refused,
              basket: await basketWords(),
            },
          };
        }
        case 'change_basket': {
          const id = String(input['product_id'] ?? '');
          const quantity = Math.min(99, Math.max(0, Math.round(Number(input['quantity']) || 0)));
          if (!lines.some(([line]) => line === id))
            return { result: { ok: false, why: 'That is not in their basket.' } };
          lines =
            quantity === 0
              ? lines.filter(([line]) => line !== id)
              : lines.map(([line, was]) => (line === id ? [line, quantity] : [line, was]));
          return { result: { ok: true, basket: await basketWords() } };
        }
        case 'start_checkout': {
          if (lines.length === 0)
            return { result: { ok: false, why: 'Their basket is empty: nothing to send.' } };
          checkout = true;
          return {
            result: {
              ok: true,
              note: 'The line now reads the order back and takes their yes. Say only a few words.',
            },
          };
        }
        default:
          return { result: { ok: false, why: 'Not available on the telephone.' } };
      }
    };
    const outcome = await brain.talk({
      text: heard,
      who: { kind: accountKind, firstName: caller ? firstName(caller.displayName) : null },
      channel: 'phone',
      history: await recentTurns(app.ctx, sid),
      basket: await basketWords(),
      run,
      waitMs: 11_000,
      only: PHONE_TOOL_NAMES,
    });
    if (!outcome || outcome.reply.trim() === '') return null;
    request.oziNote = {
      brain: 'model',
      outcome: checkout ? 'asked' : 'answered',
      model: brain.model,
      accountKind,
    };
    const after = { ...state, lines, quiet: 0 };
    if (checkout && lines.length > 0) return confirmTwiml(after, sid, outcome.reply);
    return ask(outcome.reply, next({ ...after, step: 'items' }, sid));
  }

  /* -------------------------------------------------------------- the call arrives */

  app.post('/webhooks/twilio/voice', async (request, response) => {
    const params = verified(request);
    if (!params) return refused(response);
    forget();

    const sid = params['CallSid'] ?? '';
    const outbound = (params['Direction'] ?? '').startsWith('outbound');
    const phone = ukPhone(outbound ? (params['To'] ?? '') : (params['From'] ?? ''));
    const assistant = config.assistantName;

    // Ringing back after a cut-off call: carry on where they were.
    const resumed = (request.query as { s?: string }).s;
    if (outbound && resumed) {
      const state = openState(resumed, env.authTokenSecret, now());
      if (state && phone) {
        calls.set(sid, {
          phone,
          sealed: resumed,
          finished: false,
          calledBack: true,
          at: now().getTime(),
        });
        const opening = `Hello, it's ${assistant}, ringing you back because we were cut off.`;
        if (state.step === 'items' && state.lines.length > 0) {
          const { words } = await readBack(state.lines);
          return reply(response, more(state, sid, `${opening} So far you have ${words}.`));
        }
        if (!state.shopperId) {
          return reply(
            response,
            ask(
              `${opening} What is your first name and your surname?`,
              next({ ...state, step: 'name', quiet: 0 }, sid),
            ),
          );
        }
        return reply(
          response,
          ask(
            `${opening} Let's carry on. What would you like?`,
            next({ ...state, step: 'items', quiet: 0 }, sid),
          ),
        );
      }
    }

    if (!phone) {
      return reply(
        response,
        goodbye(
          `Hello, I'm ${assistant}. Your number is hidden, so I can't find your account. Please ring again with your number showing. Goodbye.`,
        ),
      );
    }

    const shopper = await repository.shoppers.findByPhone(phone);
    calls.set(sid, {
      phone,
      sealed: null,
      finished: false,
      calledBack: false,
      at: now().getTime(),
    });

    if (!shopper) {
      calls.get(sid)!.finished = true;
      return reply(
        response,
        ask(
          `Hello, I'm ${assistant}, from ${config.productName}. ${config.motto} I don't have an account for this number yet. Just in case this call gets cut off, I'd like to keep your number so I can call you back. May I? Say yes or no.${personHint()}`,
          next({ step: 'consent', lines: [], quiet: 0, callBack: false }, sid),
        ),
      );
    }

    const cards = await repository.paymentMethods.listForShopper(shopper.id);
    if ((cards.length === 0 || shopper.deliveryAddress.trim() === '') && canLink(phone)) {
      return reply(
        response,
        ask(
          `Hello ${firstName(shopper.displayName)}, it's ${assistant}. Your card and home address aren't set up yet. ${OFFER}`,
          next({ step: 'offer', shopperId: shopper.id, lines: [], quiet: 0, callBack: true }, sid),
        ),
      );
    }
    if (cards.length === 0 || shopper.deliveryAddress.trim() === '') {
      finish(sid);
      const texted = await textLink(phone, shopper.displayName);
      return reply(
        response,
        goodbye(
          `Hello ${firstName(shopper.displayName)}, it's ${assistant}. To order by phone, your card and home address need adding once, on the website, by you or someone you trust. A card is never given to me on a call. ` +
            (texted
              ? "I've sent you a text with the link. "
              : `The address is ${(env.primaryOrigin ?? '').replace(/^https?:\/\//, '')}. `) +
            'Once that is done, ring me and I will take your order. Goodbye.',
        ),
      );
    }

    return reply(
      response,
      ask(
        `Hello ${firstName(shopper.displayName)}, it's ${assistant}. What would you like from the shop today? For example, say: two pints of milk and a loaf of bread.${personHint()}`,
        next({ step: 'items', shopperId: shopper.id, lines: [], quiet: 0, callBack: true }, sid),
      ),
    );
  });

  /* -------------------------------------------------------------- each answer */

  app.post('/webhooks/twilio/voice/step', async (request, response) => {
    const params = verified(request);
    if (!params) return refused(response);
    const sid = params['CallSid'] ?? '';
    const sealed = (request.query as { s?: string }).s ?? '';
    const state = openState(sealed, env.authTokenSecret, now());
    if (!state) {
      finish(sid);
      return reply(
        response,
        goodbye('Sorry, that took too long and I lost my place. Please ring again. Goodbye.'),
      );
    }
    const remembered = calls.get(sid);
    if (remembered) {
      remembered.finished = false;
      remembered.sealed = sealed;
      remembered.at = now().getTime();
    }

    const heard = (params['SpeechResult'] ?? '').trim();
    if (env.humanLinePhone && (params['Digits'] === '0' || PERSON.test(heard))) {
      const ours = (params['Direction'] ?? '').startsWith('outbound')
        ? params['From']
        : params['To'];
      return reply(response, toPerson(sid, ours ?? ''));
    }
    if (heard === '' && params['Digits']) {
      return reply(
        response,
        ask(
          "Sorry, I didn't catch that. Please say what you'd like.",
          next({ ...state, quiet: 0 }, sid),
        ),
      );
    }
    if (heard === '') {
      if (state.quiet >= 1) {
        finish(sid);
        return reply(
          response,
          goodbye("I can't hear anything, so I'll say goodbye for now. Ring again any time."),
        );
      }
      return reply(
        response,
        ask(
          "Sorry, I didn't hear anything. Please say that again.",
          next({ ...state, quiet: state.quiet + 1 }, sid),
        ),
      );
    }

    if (wantsToStop(heard) && state.step !== 'items') {
      finish(sid);
      request.oziNote = { brain: 'flow', outcome: 'stopped' };
      return reply(response, goodbye('All right, nothing has been ordered. Goodbye.'));
    }

    switch (state.step) {
      case 'consent': {
        const answer = parseYesNo(heard);
        if (answer === null) {
          return reply(
            response,
            ask(
              'Sorry, was that a yes or a no? May I keep your number, just for this call?',
              next({ ...state, quiet: 0 }, sid),
            ),
          );
        }
        if (remembered) remembered.finished = answer === 'no';
        return reply(
          response,
          ask(
            answer === 'yes'
              ? 'Thank you. What is your first name and your surname?'
              : "That's fine, I won't keep it. What is your first name and your surname?",
            next({ ...state, step: 'name', callBack: answer === 'yes', quiet: 0 }, sid),
          ),
        );
      }

      case 'name': {
        const name = heard
          .replace(/^(my name is|my name's|it's|it is|i'm|i am|this is)\s+/i, '')
          .replace(/[.!?]+$/, '')
          .trim()
          .slice(0, 60);
        const phone = remembered?.phone ?? ukPhone(params['From'] ?? '') ?? '';
        if (canLink(phone)) {
          if (remembered) remembered.finished = !state.callBack;
          return reply(
            response,
            ask(
              `Thank you, ${firstName(name)}. ${OFFER}`,
              next({ ...state, step: 'offer', name, quiet: 0 }, sid),
            ),
          );
        }
        finish(sid);
        const texted = phone ? await textLink(phone, name) : false;
        return reply(
          response,
          goodbye(
            `Thank you, ${firstName(name)}. To order by phone you need an account with a card, added once on the website, by you or someone you trust. A card is never given to me on a call. ` +
              (texted
                ? "I've sent you a text with the link. "
                : `The website is ${(env.primaryOrigin ?? '').replace(/^https?:\/\//, '')}. `) +
              'Once it is set up, ring this number and I will take your order. Goodbye.',
          ),
        );
      }

      case 'offer': {
        const answer = parseYesNo(heard);
        if (answer === 'yes') {
          return reply(
            response,
            ask(
              'Lovely. What would you like from the shop? For example, say: two pints of milk and a loaf of bread.',
              next({ ...state, step: 'items', link: true, quiet: 0 }, sid),
            ),
          );
        }
        if (answer === null) {
          return reply(
            response,
            ask('Sorry, was that a yes or a no?', next({ ...state, quiet: 0 }, sid)),
          );
        }
        finish(sid);
        const phone = remembered?.phone ?? ukPhone(params['From'] ?? '') ?? '';
        const texted = phone ? await textLink(phone, state.name ?? null) : false;
        return reply(
          response,
          goodbye(
            `All right. ${texted ? "I've texted you the link to set up an account on the website instead. " : ''}Ring me any time. Goodbye.`,
          ),
        );
      }

      case 'items': {
        // "Cancel my membership": as easy by telephone as joining (ruling 58).
        if (CANCEL_PLAN.test(heard) && state.shopperId) {
          const caller = await repository.shoppers.findById(state.shopperId);
          if (caller) {
            const { message } = await cancelPlanFor(app.ctx, caller);
            return reply(
              response,
              ask(
                `${message} Is there anything you'd like from the shop? If not, say goodbye.`,
                next({ ...state, quiet: 0 }, sid),
              ),
            );
          }
        }

        if (wantsToStop(heard)) {
          finish(sid);
          request.oziNote = { brain: 'flow', outcome: 'stopped' };
          return reply(response, goodbye('All right, nothing has been ordered. Goodbye.'));
        }
        if (REPEAT.test(heard)) {
          if (state.lines.length === 0) {
            return reply(
              response,
              ask('What would you like from the shop?', next({ ...state, quiet: 0 }, sid)),
            );
          }
          const { words } = await readBack(state.lines);
          return reply(response, more(state, sid, `So far you have ${words}.`));
        }

        // "Take off the milk."
        const removing = REMOVE.exec(heard);
        if (removing && state.lines.length > 0 && !DONE.test(heard)) {
          const wanted = thingAskedFor(removing[4] ?? '');
          const items = await repository.catalogue.findManyByIds(state.lines.map(([id]) => id));
          const gone = items.find((item) => item.name.toLowerCase().includes(wanted));
          if (gone) {
            const lines = state.lines.filter(([id]) => id !== gone.id);
            if (lines.length === 0) {
              return reply(
                response,
                ask(
                  `I've taken off the ${gone.name}. Your basket is empty. What would you like?`,
                  next({ ...state, lines, quiet: 0 }, sid),
                ),
              );
            }
            return reply(
              response,
              more({ ...state, lines }, sid, `I've taken off the ${gone.name}.`),
            );
          }
        }

        if (DONE.test(heard)) {
          if (state.lines.length === 0) {
            finish(sid);
            return reply(
              response,
              goodbye("There's nothing in your basket, so nothing has been ordered. Goodbye."),
            );
          }
          return reply(response, await confirmTwiml(state, sid));
        }

        // The conversation first (13 November 2026, Anthony: "let the telephone order go
        // straight to the model"): whatever they said goes to the same conversation as the app,
        // with tools that fill this call's basket. The read-back and the yes stay the line's own.
        const talker = app.ctx.brain;
        if (talker?.talk && !state.away) {
          const talked = await talkOnTheLine(state, sid, heard, request);
          if (talked) return reply(response, talked);
          // Not reached: said plainly, once, and the call carries on the simpler way.
          request.log.error({ sid }, 'The model gave no answer on the telephone line.');
          request.oziNote = { brain: 'flow', outcome: 'unanswered' };
          return reply(
            response,
            ask(
              'I could not reach my assistant just now, and I will not make an answer up. Nothing has been ordered or changed. I can still take your order the simple way. Please say what you would like, one or two things at a time.',
              next({ ...state, away: true, quiet: 0 }, sid),
            ),
          );
        }

        const { items: asked } = splitItems(heard, config.assistantName);
        let { added, missing, tooDear, lines, said, estimated } = await addAsked(
          asked,
          state.lines,
        );
        let brain: Brain = 'shopping';
        if (added.length === 0 && tooDear.length === 0) {
          // Not shopping at all, perhaps: "how are you", "what do you deliver", "thank you".
          // The telephone answers from the same phrase book as the app (ruling 68), learned
          // answers included, before it says it could not find anything.
          // Only a clear, known phrase is answered from the book first (31 October 2026); anything
          // open goes to the model, and the book's looser match is kept for when it is away.
          const known = phraseReply(
            heard,
            state.lines.length,
            'exact',
            'shopper',
            config,
            liveBook(app),
          );
          if (known) {
            request.oziNote = { brain: 'phrases', outcome: 'answered' };
            return reply(response, more({ ...state, lines }, sid, known));
          }
          // Then the language model (ruling 69): "grab me a couple of crates of eggs, I've run out" is
          // shopping the parser cannot see; a question gets an answer. The line knows the caller
          // when their number is on an account, and the call so far (31 October 2026).
          const basketItems = await repository.catalogue.findManyByIds(
            state.lines.map(([id]) => id),
          );
          const caller = state.shopperId
            ? await repository.shoppers.findById(state.shopperId)
            : null;
          const accountKind = caller ? ('shopper' as const) : ('visitor' as const);
          const allowed =
            app.ctx.brain !== null &&
            modelTurnsOf(app.ctx).take(
              caller ? `shopper:${caller.id}` : `call:${sid}`,
              config.ozi.maxModelTurnsPerDay,
              now(),
            );
          const understood = allowed
            ? await app.ctx.brain?.understand({
                text: heard,
                account: 'shopper',
                channel: 'phone',
                basket: basketItems.map((item) => item.name),
                who: {
                  kind: accountKind,
                  firstName: caller ? firstName(caller.displayName) : null,
                },
                history: await recentTurns(app.ctx, sid),
              })
            : null;
          if (!understood) {
            const looser = phraseReply(
              heard,
              state.lines.length,
              'within',
              'shopper',
              config,
              liveBook(app),
            );
            if (looser) {
              request.oziNote = { brain: 'phrases', outcome: 'answered', accountKind };
              return reply(response, more({ ...state, lines }, sid, looser));
            }
          }
          if (understood) {
            brain = 'model';
            if (understood.kind === 'items' && understood.items.length > 0) {
              ({ added, missing, tooDear, lines, said, estimated } = await addAsked(
                understood.items.map(itemWords),
                state.lines,
              ));
            } else if (understood.kind === 'done' && state.lines.length > 0) {
              return reply(response, await confirmTwiml(state, sid));
            } else if (understood.kind === 'stop') {
              finish(sid);
              request.oziNote = { brain, outcome: 'stopped' };
              return reply(response, goodbye('All right, nothing has been ordered. Goodbye.'));
            } else if (understood.reply) {
              request.oziNote = {
                brain,
                outcome: 'answered',
                model: app.ctx.brain?.model ?? null,
                accountKind,
              };
              return reply(response, more({ ...state, lines }, sid, understood.reply));
            }
          }
        }
        const notFound =
          (estimated.length > 0
            ? ` ${listWords(estimated)} ${estimated.length === 1 ? "wasn't" : "weren't"} in my list yet, so the price is an estimate. You pay what the till says.`
            : '') +
          (said.length > 0 ? ` ${said.join(' ')}` : '') +
          (missing.length > 0
            ? ` I don't have ${listWords(missing)} in my list yet. I've noted it so we can add it.`
            : '') +
          (tooDear.length > 0
            ? ` I can't bring ${listWords(tooDear)}: no single product can cost more than ${money(config.fees.maximumProductPence)}.`
            : '');
        if (added.length === 0) {
          request.oziNote = { brain, outcome: 'not-found' };
          return reply(
            response,
            ask(
              `Sorry,${notFound || " I didn't catch that."} Please say what you would like, for example: a loaf of bread.`,
              next({ ...state, lines, quiet: 0 }, sid),
            ),
          );
        }
        request.oziNote = { brain, outcome: 'added' };
        return reply(
          response,
          more({ ...state, lines }, sid, `I've added ${listWords(added)}.${notFound}`),
        );
      }

      case 'area': {
        // No Runner in their area yet (Anthony, 30 October 2026): they were told, and choose.
        const caller = state.shopperId ? await repository.shoppers.findById(state.shopperId) : null;
        if (SEND_LINK.test(heard) && caller) {
          const sent = await textInvite(caller);
          return reply(
            response,
            ask(
              `${sent ? "I've texted you the link to pass on to a driver." : 'Sorry, I could not text the link just now.'} ${config.areas.goAheadQuestion} Say yes or no.`,
              next({ ...state, quiet: 0 }, sid),
            ),
          );
        }
        const answer = parseYesNo(heard);
        if (answer === 'yes') {
          return reply(response, await confirmTwiml({ ...state, areaWarned: true }, sid));
        }
        if (answer === 'no') {
          finish(sid);
          request.oziNote = { brain: 'flow', outcome: 'stopped' };
          return reply(
            response,
            goodbye(
              'All right. Nothing has been ordered, and nothing has been charged. Thank you for ringing. Goodbye.',
            ),
          );
        }
        return reply(
          response,
          ask(
            `Sorry, was that a yes or a no? ${config.areas.goAheadQuestion}`,
            next({ ...state, quiet: 0 }, sid),
          ),
        );
      }

      case 'confirm': {
        // "Deliver it on Saturday morning", "take the money on the first at five past midnight"
        // (ruling 78): the booking is changed and the whole order read back again for the yes.
        const said = parseSpokenSchedule(heard, now());
        if (
          said.deliveryDay ||
          said.window ||
          said.chargeDay ||
          said.chargeTime ||
          said.bank ||
          // "As soon as possible" and "take it now" only change something already booked.
          (state.booking && (said.asap || said.chargeNow))
        ) {
          return reply(response, await rebook(state, sid, said));
        }
        const answer = parseYesNo(heard);
        if (answer === 'no') {
          return reply(
            response,
            more(
              state,
              sid,
              'All right, nothing has been sent. You can add something, or say take off and the item.',
            ),
          );
        }
        if (answer !== 'yes') {
          return reply(response, await confirmTwiml(state, sid, 'Sorry, was that a yes or a no?'));
        }
        finish(sid);
        request.oziNote = { brain: 'flow', outcome: 'sent' };
        if (state.link) {
          const phone = remembered?.phone ?? ukPhone(params['From'] ?? '') ?? '';
          return reply(response, await sendLink(state, phone));
        }
        return reply(response, await placeOrder(state, sid));
      }
    }
  });

  /**
   * A basket over £150 (ruling 61), told plainly and gently with both choices. By phone the most
   * that can be taken is the voice ceiling, so keeping everything is for the app or website.
   */
  function overOneRunnerOnPhone(state: CallState, sid: string): string {
    return ask(
      `${overOneRunnerWords(config.fees, money)} By phone I can take up to ${money(config.voice.paymentCeilingPence)}, so to keep everything, please use the app or the website. Or say take off and something, or say cancel.`,
      next({ ...state, step: 'items', quiet: 0 }, sid),
    );
  }

  /** Texts the caller their referral link, worded for inviting a driver to sign up as a Runner. */
  async function textInvite(shopper: Shopper): Promise<boolean> {
    if (!canLink(shopper.phone) || !app.ctx.sendText) return false;
    const link = runnerInviteLink(env.primaryOrigin ?? '', shopper.handle);
    try {
      await app.ctx.sendText(
        shopper.phone,
        `${config.productName}: ${config.areas.inviteDriverWords.replace('{link}', link)}`,
      );
      return true;
    } catch (failure) {
      app.log.warn({ err: failure }, 'The referral link could not be texted.');
      return false;
    }
  }

  /**
   * Before the yes (Anthony, 30 October 2026): where the caller's home area has no approved
   * Runner able to work yet, or is paused, Ozi says so gently and asks whether they would still
   * like to go ahead. Once a call. Null when there is nothing to say, or no address to go by.
   */
  async function areaWarning(
    state: CallState,
    sid: string,
    shopper: Shopper | null,
  ): Promise<string | null> {
    if (state.areaWarned || !shopper || shopper.deliveryAddress.trim() === '') return null;
    const area = await orderAreaState(app.ctx, shopper.deliveryAddress).catch(() => null);
    if (!area?.warn) return null;
    await noteWarned(app.ctx, shopper, shopper.deliveryAddress, app.log);
    const link = canLink(shopper.phone)
      ? " Or say send the link, and I'll text you a link to pass on to a driver."
      : '';
    return ask(
      `${config.areas.noRunnerWords} ${config.areas.goAheadQuestion} Say yes or no.${link}`,
      next({ ...state, step: 'area', quiet: 0 }, sid),
    );
  }

  /** The order read back slowly: everything, the cost, the card and the address. */
  async function confirmTwiml(state: CallState, sid: string, opening = ''): Promise<string> {
    if (state.link) {
      const read = await readBackForYes(state, sid, state.shopperId);
      if ('said' in read) return read.said;
      const { priced, words, allowanceWords } = read;
      const ceiling = config.voice.paymentCeilingPence;
      if (priced.parts.length > 1) return overOneRunnerOnPhone(state, sid);
      if (priced.totalPence > ceiling) {
        return ask(
          `That comes to ${money(priced.totalPence)}, and the most I can take by phone is ${money(ceiling)}. Please say take off and something, or say cancel.`,
          next({ ...state, step: 'items', quiet: 0 }, sid),
        );
      }
      // Paid by link, the address is given on the payment page; a caller we know is warned by
      // their home address.
      const known = state.shopperId ? await repository.shoppers.findById(state.shopperId) : null;
      const warning = await areaWarning(state, sid, known);
      if (warning) return warning;
      phoneCheckoutViewed(state, known, priced);
      return ask(
        `${opening ? `${opening} ` : ''}Here is your order. ${words}. ${costWords(priced, allowanceWords)}. You pay what the till says for the shopping. ${state.booking ? `${phoneBookingWords(state.booking, false)} ` : ''}I'll text you a secure link from our payment company to pay and give your delivery address, and your card is kept safely by them for next time. ${state.booking ? 'A Runner is sent on the day once you have paid.' : "A Runner is sent once you've paid."} Shall I send the link? Say yes or no.${state.booking ? '' : ANOTHER_DAY}`,
        next({ ...state, step: 'confirm', agreedTotalPence: priced.totalPence, quiet: 0 }, sid),
      );
    }
    const shopper = state.shopperId ? await repository.shoppers.findById(state.shopperId) : null;
    if (!shopper)
      return goodbye('Sorry, I could not find your account. Please ring again. Goodbye.');
    const read = await readBackForYes(state, sid, shopper.id, state.booking?.deliveryDay);
    if ('said' in read) return read.said;
    const { priced, words, allowanceWords } = read;
    const ceiling = config.voice.paymentCeilingPence;
    if (priced.parts.length > 1) return overOneRunnerOnPhone(state, sid);
    if (priced.totalPence > ceiling) {
      return ask(
        `That comes to ${money(priced.totalPence)}, and the most I can take by phone is ${money(ceiling)}. Please say take off and something, or say cancel.`,
        next({ ...state, step: 'items', quiet: 0 }, sid),
      );
    }
    const warning = await areaWarning(state, sid, shopper);
    if (warning) return warning;
    phoneCheckoutViewed(state, shopper, priced);
    const cards = await repository.paymentMethods.listForShopper(shopper.id);
    const card = cards[0];
    return ask(
      `${opening ? `${opening} ` : ''}Here is your order. ${words}. ${costWords(priced, allowanceWords)}, taken from your card ending ${card?.lastFour.split('').join(' ') ?? ''}. You pay what the till says for the shopping. ${state.booking ? `${phoneBookingWords(state.booking, true)} ` : ''}It goes to your home address: ${shopper.deliveryAddress}. Shall I send it? Say yes or no.${state.booking ? '' : ANOTHER_DAY}`,
      next({ ...state, step: 'confirm', agreedTotalPence: priced.totalPence, quiet: 0 }, sid),
    );
  }

  /**
   * A telephone order paid by a texted link (ruling 48). The person is kept as a Shopper by
   * their number and the name they gave, so a Runner can be sent and their next call knows
   * them; nothing else about them is asked. The order is confirmed now, by their spoken yes,
   * and only paid, and only sent to a Runner, once they pay on Stripe's page.
   */
  async function sendLink(state: CallState, phone: string): Promise<string> {
    const sorry =
      'Sorry, I could not send the link just now. Nothing has been charged. Please ring again. Goodbye.';
    if (!phone || state.agreedTotalPence === undefined || !app.ctx.sendText) return goodbye(sorry);
    const { priced, words } = await readBack(
      state.lines,
      state.shopperId,
      state.booking?.deliveryDay,
      true,
    );
    if (priced.totalPence !== state.agreedTotalPence) {
      return goodbye(
        `The price changed while we were talking. It is now ${money(priced.totalPence)}. Nothing has been charged. Please ring again. Goodbye.`,
      );
    }
    let shopper =
      (state.shopperId ? await repository.shoppers.findById(state.shopperId) : null) ??
      (await repository.shoppers.findByPhone(phone));
    if (!shopper) {
      const displayName = state.name?.trim() || 'Telephone customer';
      let handle = suggestHandle(displayName, 1);
      for (let attempt = 2; await repository.shoppers.findByHandle(handle); attempt += 1) {
        handle = suggestHandle(displayName, attempt);
      }
      shopper = await repository.shoppers.create({
        displayName,
        handle,
        phone,
        preferredLanguage: 'en-GB',
        doorstepProtocol: '',
        deliveryAddress: '',
        substitutionDefault: 'ask_me',
        budgetCapPence: null,
        // Their free month starts with this first order (ruling 58), with pay-as-you-go delivery.
        freeMonthUntil: freeMonthEnd(config, now()),
      });
    }
    const at = now();
    const order = await repository.orders.create({
      shopperId: shopper.id,
      status: 'confirmed',
      goodsEstimatePence: priced.goodsPence,
      runnerPaymentPence: runnerPaymentFor(carriedPence(priced.lines), config.fees),
      itemChargesPence: priced.itemChargesPence,
      feePence: priced.feePence,
      allowanceExtraPence: priced.allowanceExtraPence,
      totalEstimatePence: priced.totalPence,
      // A restaurant order keeps its restaurant and the discount agreed now (30 October 2026).
      ...(priced.restaurant
        ? {
            restaurantShopId: priced.restaurant.shopId,
            restaurantDiscountPercent: priced.restaurant.discountPercent,
          }
        : {}),
      deliveryPlan: priced.plan,
      deliveryAddress: '',
      doorstepProtocolSnapshot: shopper.doorstepProtocol,
      spokenConfirmationAt: at,
      confirmationChannel: 'voice',
      confirmationStatement:
        `By telephone: yes to ${words}, about ${money(priced.totalPence)}, paid by a texted link.${state.booking ? ` ${phoneBookingWords(state.booking, false)}` : ''}`.slice(
          0,
          1200,
        ),
      // Booked for a later day (ruling 78): paid on the link now, offered on the day.
      ...(state.booking
        ? scheduleFields(app.ctx, {
            deliveryDay: state.booking.deliveryDay,
            window: state.booking.window,
            pay: 'now',
          })
        : {}),
      items: priced.lines.map(orderItemFor),
    });
    const origin = env.primaryOrigin ?? '';
    let url: string;
    try {
      ({ url } = await app.ctx.payments.createPaymentLink({
        orderId: order.id,
        amountPence: priced.totalPence,
        currency: config.fees.currency,
        description: `${config.productName}: shopping and delivery`,
        customerId: shopper.stripeCustomerId,
        successUrl: origin,
        cancelUrl: origin,
        expiresAt: Math.floor(at.getTime() / 1000) + 23 * 3600,
      }));
    } catch (failure) {
      app.log.error({ err: failure, orderId: order.id }, 'A payment link could not be made.');
      await repository.orders.update(order.id, {
        status: 'cancelled',
        cancelledAt: at,
        cancelReason: 'A telephone order: the payment link could not be made.',
      });
      return goodbye(sorry);
    }
    try {
      await app.ctx.sendText(
        phone,
        `${config.productName}: here is your secure link to pay for your shopping (about ${money(priced.totalPence)}) and give your delivery address: ${url} . It works for 23 hours. A Runner is sent as soon as you've paid. We will never ask for your card on a call.`,
      );
    } catch (failure) {
      app.log.error({ err: failure, orderId: order.id }, 'The payment link could not be texted.');
      await repository.orders.update(order.id, {
        status: 'cancelled',
        cancelledAt: at,
        cancelReason: 'A telephone order: the payment link could not be texted.',
      });
      return goodbye(sorry);
    }
    return goodbye(
      `I've sent the link by text. Once you've paid, a Runner will be on the way, and I'll text you as your order goes along. ${config.motto} Goodbye.`,
    );
  }

  /** Said after the question when nothing is booked yet: how to have it another day. */
  const ANOTHER_DAY =
    ' Or, to have it brought on another day, say the day, for example: deliver it on Saturday morning.';

  /** The booking in words, as agreed with the yes (ruling 78): the day, the money and the till. */
  function phoneBookingWords(
    booking: NonNullable<CallState['booking']>,
    savedCard: boolean,
  ): string {
    const later = savedCard && Boolean(booking.chargeDay || booking.chargeTime);
    return scheduleAgreementWords(
      {
        deliveryDay: booking.deliveryDay,
        window: booking.window,
        chargePlan: later ? 'scheduled' : 'now',
        chargeDay: booking.chargeDay ?? booking.deliveryDay,
        chargeTime: booking.chargeTime ?? config.scheduled.defaultChargeTime,
      },
      config.scheduled,
    ).replace(
      'The money is taken from your card now.',
      savedCard ? 'The money is taken from your card now.' : 'You pay on the link now.',
    );
  }

  /**
   * The caller named a day, a time of day, or when to take the money (ruling 78): the booking
   * is changed, checked, and the whole order read back again for the yes.
   */
  async function rebook(
    state: CallState,
    sid: string,
    said: ReturnType<typeof parseSpokenSchedule>,
  ): Promise<string> {
    if (said.bank) {
      return confirmTwiml(
        state,
        sid,
        'Paying by bank transfer can be chosen in the app or on the website. By phone, the money is taken from your card.',
      );
    }
    if (said.asap) {
      const { booking: _dropped, ...rest } = state;
      void _dropped;
      return confirmTwiml({ ...rest }, sid, 'All right, as soon as possible.');
    }
    const deliveryDay = said.deliveryDay ?? state.booking?.deliveryDay;
    if (!deliveryDay) {
      return confirmTwiml(
        state,
        sid,
        'Which day would you like it? Say a day, for example: deliver it on Saturday morning.',
      );
    }
    const booking: NonNullable<CallState['booking']> = {
      deliveryDay,
      window: said.window ?? state.booking?.window ?? 'morning',
    };
    if (!said.chargeNow) {
      const chargeDay = said.chargeDay ?? state.booking?.chargeDay;
      const chargeTime = said.chargeTime ?? state.booking?.chargeTime;
      if (chargeDay) booking.chargeDay = chargeDay;
      if (chargeTime) booking.chargeTime = chargeTime;
      if (!booking.chargeDay && booking.chargeTime) booking.chargeDay = deliveryDay;
    }
    let opening = '';
    if (state.link && (booking.chargeDay || booking.chargeTime)) {
      delete booking.chargeDay;
      delete booking.chargeTime;
      opening = 'On the link, the money is taken when you pay. ';
    }
    const later = Boolean(booking.chargeDay || booking.chargeTime);
    const check = checkSchedule(
      {
        deliveryDay: booking.deliveryDay,
        window: booking.window,
        chargePlan: later ? 'scheduled' : 'now',
        chargeDay: booking.chargeDay,
        chargeTime: booking.chargeTime ?? config.scheduled.defaultChargeTime,
      },
      now(),
      config.scheduled,
    );
    if (!check.ok) return confirmTwiml(state, sid, check.message);
    return confirmTwiml(
      { ...state, booking },
      sid,
      `${opening}All right, ${dayWords(booking.deliveryDay)}, in the ${booking.window}.`,
    );
  }

  /** The order goes through exactly the checks an order in the app goes through. */
  async function placeOrder(state: CallState, sid: string): Promise<string> {
    const shopper = state.shopperId ? await repository.shoppers.findById(state.shopperId) : null;
    const cards = shopper ? await repository.paymentMethods.listForShopper(shopper.id) : [];
    if (!shopper || !cards[0] || state.agreedTotalPence === undefined) {
      return goodbye(
        'Sorry, I could not send that. Nothing has been charged. Please ring again. Goodbye.',
      );
    }
    const { words } = await readBack(state.lines);
    const booking = state.booking;
    const token = signSession(
      {
        accountId: shopper.id,
        role: 'shopper',
        expiresAt: Math.floor(now().getTime() / 1000) + 120,
      },
      env.authTokenSecret,
    );
    const placed = await app.inject({
      method: 'POST',
      url: '/orders',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        lines: state.lines.map(([catalogueItemId, quantity]) => ({ catalogueItemId, quantity })),
        deliveryAddress: shopper.deliveryAddress,
        paymentMethodId: cards[0].id,
        ...(booking
          ? {
              schedule: {
                deliveryDay: booking.deliveryDay,
                window: booking.window,
                pay: booking.chargeDay || booking.chargeTime ? 'scheduled' : 'now',
                ...(booking.chargeDay ? { chargeDay: booking.chargeDay } : {}),
                ...(booking.chargeTime ? { chargeTime: booking.chargeTime } : {}),
              },
            }
          : {}),
        confirmation: {
          confirmed: true,
          channel: 'voice',
          addressConfirmed: true,
          statement:
            `By telephone: yes to ${words}, about ${money(state.agreedTotalPence)}, to the home address.${booking ? ` ${phoneBookingWords(booking, true)}` : ''}`.slice(
              0,
              1200,
            ),
          agreedTotalPence: state.agreedTotalPence,
        },
      },
    });
    const body = placed.json() as {
      message?: string;
      payment?: { requiresAction?: boolean };
      error?: { message?: string };
    };
    if (placed.statusCode !== 201) {
      return goodbye(
        `${body.error?.message ?? 'Sorry, that did not go through. Nothing has been charged.'} Goodbye.`,
      );
    }
    if (body.payment?.requiresAction) {
      return goodbye(
        'Your bank wants to check it is really you before the money is taken, and that can only be done in the app or on the website. Nothing has been taken yet. Please ask someone you trust to help, or ring us. Goodbye.',
      );
    }
    const texts =
      isUkMobile(shopper.phone) && app.ctx.sendText
        ? " I'll text you as your order goes along."
        : '';
    app.log.info({ sid }, 'A telephone order was placed.');
    return goodbye(
      `${body.message ?? 'Thank you. Your order is on its way to a Runner.'}${texts} ${config.motto} Goodbye.`,
    );
  }

  /* -------------------------------------------------------------- after a person was rung */

  app.post('/webhooks/twilio/after-person', async (request, response) => {
    const params = verified(request);
    if (!params) return refused(response);
    if (params['DialCallStatus'] === 'completed')
      return reply(response, '<Response><Hangup/></Response>');
    const outbound = (params['Direction'] ?? '').startsWith('outbound');
    const caller =
      ukPhone(outbound ? (params['To'] ?? '') : (params['From'] ?? '')) ?? 'a hidden number';
    if (env.ownerAlertPhone && app.ctx.sendText) {
      await app.ctx
        .sendText(
          env.ownerAlertPhone,
          `${config.productName}: a caller asked for a person and nobody answered. Please ring back ${caller}.`,
        )
        .catch((failure: unknown) =>
          app.log.warn({ err: failure }, 'The missed call could not be texted.'),
        );
    }
    return reply(
      response,
      goodbye(
        "I'm sorry, nobody could answer just now. We'll ring you back as soon as we can. Goodbye.",
      ),
    );
  });

  /* -------------------------------------------------------------- cut off: ring back */

  app.post('/webhooks/twilio/status', async (request, response) => {
    const params = verified(request);
    if (!params) return refused(response);
    const sid = params['CallSid'] ?? '';
    const status = params['CallStatus'] ?? '';
    const call = calls.get(sid);
    if (
      call &&
      !call.finished &&
      !call.calledBack &&
      call.sealed &&
      ['completed', 'failed', 'no-answer', 'busy'].includes(status) &&
      app.ctx.placeCall
    ) {
      const state = openState(call.sealed, env.authTokenSecret, now());
      if (state?.callBack) {
        call.calledBack = true;
        await app.ctx
          .placeCall(
            call.phone,
            `${base()}/voice?s=${encodeURIComponent(call.sealed)}`,
            `${base()}/status`,
          )
          .catch((failure: unknown) => {
            app.log.warn({ err: failure }, 'Could not ring a caller back.');
          });
      }
    }
    if (call && ['completed', 'failed', 'no-answer', 'busy', 'canceled'].includes(status)) {
      call.finished = true;
    }
    return response.status(204).send();
  });

  /* -------------------------------------------------------------- a text to the number */

  app.post('/webhooks/twilio/sms', async (request, response) => {
    const params = verified(request);
    if (!params) return refused(response);
    /** A text and its answer, in Ozi's memory (ruling 68); the number is never written. */
    const texted = (message: string, outcome: Outcome): FastifyReply => {
      void remember(
        app.ctx,
        {
          channel: 'text',
          account: 'shopper',
          conversation: `sms:${params['From'] ?? ''}`,
          turn: 0,
          heard: params['Body'] ?? '',
          said: message,
          brain: 'flow',
          outcome,
        },
        request.log,
      );
      return response
        .type('text/xml; charset=utf-8')
        .send(`<Response><Message>${escapeXml(message)}</Message></Response>`);
    };
    // The one word that stops a regular order, texted back to its notice (Rule Five).
    const skipped = await skipByText(
      app.ctx,
      ukPhone(params['From'] ?? '') ?? '',
      params['Body'] ?? '',
    ).catch(() => null);
    if (skipped) return texted(`${config.productName}: ${skipped}`, 'answered');
    // SIMILAR or LEAVE, texted back to a Runner's question (16 October 2026).
    const answered = await answerByText(
      app.ctx,
      ukPhone(params['From'] ?? '') ?? '',
      params['Body'] ?? '',
    ).catch(() => null);
    if (answered) return texted(`${config.productName}: ${answered}`, 'answered');
    const site = env.primaryOrigin ?? '';
    return texted(
      `${config.productName}: texts to this number are not read. Ring it to order with ${config.assistantName}, or use ${site} . We will never ask for your card or a code by text.`,
      'refused',
    );
  });
}
