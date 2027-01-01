import '@testing-library/jest-dom/vitest';

import { afterEach, beforeEach, vi } from 'vitest';
import { cleanup, configure } from '@testing-library/react';

import { storeConfig } from '../src/config';
import { clearRunnerToken, clearToken } from '../src/lib/session';
import { forgetCardEntry } from '../src/lib/stripe';
import { setVoiceEngine } from '../src/voice';

/**
 * How long `waitFor` and `findBy` keep trying. The default is one second, which is fine on
 * a developer's machine and marginal on a build container: the screens here wait on the
 * session being restored and on the payment methods arriving before they settle. Waiting
 * longer costs nothing when the assertion passes, because these return as soon as it does.
 */
configure({ asyncUtilTimeout: 8_000 });

/**
 * jsdom has no document language by default, and no layout engine. The language is set here
 * because the real `index.html` sets it and every screen is judged against WCAG with it in
 * place. The missing layout engine is the reason axe reports colour contrast as
 * "incomplete" rather than passing in these tests; contrast is checked separately, by hand,
 * against the two brand colours.
 */
beforeEach(() => {
  document.documentElement.lang = 'en-GB';
  // The smallest grocery order (ruling 103) has its own tests, in minimum-order.test.tsx, which
  // set it back. Every other test may order one pint of milk, as they always have.
  (storeConfig.fees as { minimumOrderPence: number }).minimumOrderPence = 0;
  // Ozi introduces itself on a first launch. Every test but the ones about that introduction
  // starts as a device that has already heard it, so screens are tested on their own.
  window.localStorage.setItem('ozidelivery.voice.settings', JSON.stringify({ introHeard: true }));
  // Likewise the choices Ozi reads on the first screen once a visit: heard already, unless a
  // test is about them.
  window.sessionStorage.setItem('ozidelivery.doors.read', 'yes');
  // And the welcome back a signed-in Shopper hears once a visit (ruling 47).
  window.sessionStorage.setItem('ozidelivery.welcomed', 'shopper-1');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.sessionStorage.clear();
  // The token is also kept in memory, for browsers where storage throws. Without this, a test
  // that signs in leaves the next one signed in too.
  clearToken();
  clearRunnerToken();
  // Stripe.js is loaded once per page and memoised. Tests must not inherit each other's.
  forgetCardEntry();
  // Each test gets a fresh voice engine, never one another test left in a state.
  setVoiceEngine(null);
});

/** A small catalogue, so the shopping page has something to draw. */
export const FAKE_CATALOGUE = {
  items: [
    {
      id: 'item-milk',
      name: 'Semi skimmed milk, 2 pints',
      category: 'Dairy',
      estimatedPricePence: 125,
    },
    {
      id: 'item-bread',
      name: 'White sliced bread, 800g',
      category: 'Bakery',
      estimatedPricePence: 89,
    },
  ],
  attribution: 'Prices are estimates. You pay what the till says.',
  source: 'community',
};

export const FAKE_SHOPPER = {
  id: 'shopper-1',
  displayName: 'Ada',
  handle: 'ada',
  phone: '07700 900000',
  doorstepProtocol: 'Knock loudly, I am slow to the door.',
  deliveryAddress: '12 Made Up Street, Leeds, LS1 1AA',
  substitutionDefault: 'ask_me' as const,
  budgetCapPence: null,
};

/** A Runner who has signed in, for the Runner page (ruling 88: it must really open). */
export const FAKE_RUNNER = {
  id: 'runner-1',
  name: 'Tomasz',
  phone: '+447700900123',
  rightToWorkVerified: true,
  criminalRecordCheckVerified: true,
  available: false,
  agreementCurrent: true,
  agreementAcceptedAt: '2026-10-01T10:00:00.000Z',
};

export const FAKE_CARD = {
  id: 'pm-row-1',
  lastFour: '4242',
  brand: 'visa',
  isDefault: true,
};

export interface RecordedRequest {
  path: string;
  method: string;
  body: unknown;
}

/**
 * What `/referrals/me` answers (30 October 2026): a referral link with 2 joined and 1 active,
 * not yet an Ambassador. Pass changes to see the other states.
 */
export function fakeReferrals(
  link: string,
  changes: {
    referrals?: Record<string, unknown>;
    ambassador?: Record<string, unknown>;
  } = {},
) {
  return {
    referrals: {
      link,
      joined: 2,
      active: 1,
      progress: '1 of 20 active referrals for your £10 voucher.',
      minimumActivePercent: 70,
      levels: [
        {
          activeReferrals: 20,
          rewardPence: 1000,
          label: '£10 voucher',
          reached: false,
          given: false,
        },
        {
          activeReferrals: 30,
          rewardPence: 1500,
          label: '£15 voucher',
          reached: false,
          given: false,
        },
        {
          activeReferrals: 40,
          rewardPence: 2000,
          label: '£20 voucher',
          reached: false,
          given: false,
        },
      ],
      earned: [],
      news: '',
      ...changes.referrals,
    },
    ambassador: {
      joined: false,
      agreedAt: null,
      termsVersion: '2026-11-02',
      link: null,
      termsPath: '/ambassador/terms',
      profitShareWords: '2%',
      branchShareWords: '0.5%',
      planShareWords: '5%',
      months: 12,
      holdDays: 30,
      payoutMinimumWords: '£10',
      businesses: [],
      earnedPence: 0,
      pendingPence: 0,
      availablePence: 0,
      paidPence: 0,
      deductions: [],
      canWithdraw: false,
      bankReady: false,
      withdrawals: [],
      ...changes.ambassador,
    },
  };
}

export interface ApiStubOptions {
  /** Present means signed in: a token is stored and `/me` answers with this Shopper. */
  shopper?:
    | (typeof FAKE_SHOPPER & {
        deliveryPlan?: 'payg' | 'membership' | 'plus';
        allowancePlan?: 'payg' | 'membership' | 'plus' | 'family';
        ordersThisMonth?: number;
      })
    | undefined;
  paymentMethods?: Array<typeof FAKE_CARD>;
  /** `rehearsal` keeps the card screen from ever reaching for Stripe.js. */
  paymentsMode?: 'stripe' | 'rehearsal';
  publishableKey?: string | null;
  /** An error the API should return for `POST /orders`, as the API would phrase it. */
  orderError?: string;
  /** Stripe asked for the bank's approval rather than settling straight away. */
  orderRequiresAction?: boolean;
  /** Whether the server can text a sign-in code. True unless a test says otherwise. */
  signInByText?: boolean;
  /** Whether codes by phone call can be made, for landlines. */
  signInByCall?: boolean;
  /** Whether a new account's number must be confirmed with a code first. */
  confirmAtSignUp?: boolean;
  /** What checking a sign-in code answers: a token, no account, or a wrong code. */
  verifyResult?: 'signed-in' | 'no-account' | 'wrong-code';
  /** What asking for a code answers when texts are not on yet (503), for a real number. */
  requestCodeUnavailable?: string;
  /** Whether paying by bank transfer is switched on (ruling 50; on since ruling 61). */
  bankTransfer?: boolean;
  /**
   * Whether the server says "Can we ask what stopped you?" may be asked now (30 October 2026).
   * It answers yes once, then no, as the server does within a day. False unless a test says.
   */
  askWhy?: boolean;
  /** The places `/shops` lists, and the ranking words it says with them (30 October 2026). */
  shops?: { shops: unknown[]; ranking?: string | null };
}

/**
 * The API, answered by path.
 *
 * The previous version of this helper answered every request with the catalogue, which was
 * fine while only one screen called the server. Now that signing up, saving a card and
 * sending an order all talk to it, a stub that cannot tell `/me` from `/config` would have
 * every screen quietly reading the wrong shape. So this routes on the path, and returns the
 * recorded requests so a test can assert on what was actually sent — which for the order is
 * the point of the exercise, because Rule One is about what goes on the wire.
 */
export function stubApi(options: ApiStubOptions = {}): RecordedRequest[] {
  const recorded: RecordedRequest[] = [];
  const runnerDocumentsSent: string[] = [];
  let askWhy = options.askWhy ?? false;
  let verifiedRole: 'shopper' | 'runner' = 'shopper';

  /**
   * Signed in, or signed out — never "whatever the last test left behind".
   *
   * This used to only ever write the token, so a test asking for nobody signed in inherited
   * one from the test before it and reached the signed-out state only because `/me` answered
   * 401 and the client cleared it. That worked by accident and stopped working on a slower
   * machine, where one test's request was still in flight when the next one replaced the
   * stub. Setting both states explicitly makes the order of tests stop mattering.
   */
  if (options.shopper) {
    window.localStorage.setItem('ozidelivery.session.token', 'test-token');
  } else {
    window.localStorage.removeItem('ozidelivery.session.token');
  }

  const reply = (body: unknown, status = 200): Response =>
    ({
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers({ 'content-type': 'application/json; charset=utf-8' }),
      json: async () => Promise.resolve(body),
    }) as unknown as Response;

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      /**
       * The path, with wherever the client was pointed taken off the front.
       *
       * The client's base address is baked in at build time from `VITE_API_URL`, and that
       * variable is set on the deployment: to `/api`, because there the web app and the API
       * share a hostname. Vitest reads `import.meta.env` from the same place, so on the build
       * machine every request arrived here as `/api/me` rather than `/me`, matched nothing,
       * and fell through to the 404 below. The client then treated a 404 on `/me` as a
       * refused session and signed itself out, and fourteen tests failed for a reason that
       * had nothing to do with any of them.
       *
       * Taking both the origin and the `/api` prefix off makes these tests say the same thing
       * whatever the client is pointed at, which is the only property that matters here: they
       * are about what is sent, not about where it is sent.
       */
      const path = String(url)
        .replace(/^https?:\/\/[^/]+/, '')
        .replace(/^\/api(?=\/|$)/, '');
      const method = init?.method ?? 'GET';
      const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
      recorded.push({ path, method, body });

      if (path.startsWith('/catalogue/search')) return reply(FAKE_CATALOGUE);

      // Checkout insights (30 October 2026).
      if (path === '/checkout/viewed' && method === 'POST') return reply({ recorded: true });
      if (path === '/checkout/why/ask' && method === 'POST') {
        const ask = askWhy;
        askWhy = false;
        return reply({
          ask,
          question: 'Can we ask what stopped you?',
          answers: [
            { answer: 'price', label: 'The price' },
            { answer: 'looking', label: 'Just looking' },
            { answer: 'no_runner', label: 'No Runner in my area' },
            { answer: 'other', label: 'Something else' },
          ],
        });
      }
      if (path === '/checkout/why' && method === 'POST') {
        return reply({ recorded: true, message: 'Thank you. That helps us get our prices right.' });
      }
      if (options.shops && (path === '/shops' || path.startsWith('/shops?'))) {
        return reply({ near: null, ...options.shops });
      }

      if (path === '/share') {
        return reply({ link: 'https://example.test/join?via=shopper-margaret', joined: 2 });
      }
      // Referral links and Ozi Ambassadors (30 October 2026).
      if (path === '/referrals/me') {
        return reply(fakeReferrals('https://example.test/join?via=shopper-margaret'));
      }

      // Ozi's everyday replies live on the server (ruling 44); a few stand in for them here.
      if (path === '/ozi/reply' && method === 'POST') {
        const asked = (body ?? {}) as { text?: string; mode?: string };
        const said = (asked.text ?? '')
          .toLowerCase()
          .replace(/\b(hey\s+)?(ozi|ozzy|ozzie)\b/g, ' ')
          .replace(/[^a-z' ]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const known: Record<string, string> = {
          'thank you': "You're welcome. Send me, I will deliver.",
          thanks: "You're welcome. Send me, I will deliver.",
          'who are you': "I'm Ozi, your shopping assistant.",
        };
        const hit = Object.keys(known).find((when) =>
          asked.mode === 'exact' ? said === when : ` ${said} `.includes(` ${when} `),
        );
        return reply({ reply: hit ? known[hit] : null });
      }

      if (path.startsWith('/config')) {
        return reply({
          payments: {
            mode: options.paymentsMode ?? 'rehearsal',
            publishableKey: options.publishableKey ?? null,
            supportedCardRegions: ['GB'],
          },
          signIn: {
            byText: options.signInByText ?? true,
            byCall: options.signInByCall ?? false,
            confirmAtSignUp: options.confirmAtSignUp ?? false,
          },
          ...(options.bankTransfer ? { bankTransfer: { enabled: true } } : {}),
        });
      }

      if (path === '/auth/request-code' && method === 'POST') {
        if (options.requestCodeUnavailable) {
          return reply(
            { error: { code: 'unavailable', message: options.requestCodeUnavailable } },
            503,
          );
        }
        const asked = (body ?? {}) as { channel?: string };
        return reply({
          sent: true,
          message:
            asked.channel === 'call'
              ? 'We are phoning you now. Answer, and a voice will read your code, three times. It lasts ten minutes.'
              : 'We have sent you a code. It lasts ten minutes.',
        });
      }

      if (path === '/auth/verify-code' && method === 'POST') {
        const result = options.verifyResult ?? 'signed-in';
        // The token handed out belongs to whoever just verified: a Shopper, or a Runner.
        verifiedRole =
          (body as { role?: string } | undefined)?.role === 'runner' ? 'runner' : 'shopper';
        if (result === 'wrong-code') {
          return reply({ error: { message: 'That code was not right. Try again.' } }, 401);
        }
        if (result === 'no-account') {
          return reply({
            registrationRequired: true,
            phone: '+447700900123',
            message: 'x',
            phoneProof: 'proof-token',
          });
        }
        return reply({ registrationRequired: false, token: 'signed-in-token' });
      }

      // A token handed out by signing in belongs to the fake Shopper, or to the fake Runner
      // when it was a Runner who signed in (the Runner page asks /me as the Runner).
      const authorisation = (init?.headers as Record<string, string> | undefined)?.authorization;
      if (path === '/me' && method === 'GET' && authorisation === 'Bearer signed-in-token') {
        return verifiedRole === 'runner'
          ? reply({ role: 'runner', runner: FAKE_RUNNER })
          : reply({ role: 'shopper', shopper: FAKE_SHOPPER });
      }

      if (path === '/me' && method === 'GET') {
        return options.shopper
          ? reply({ role: 'shopper', shopper: options.shopper })
          : reply({ error: { message: 'You are not signed in.' } }, 401);
      }

      if (path === '/me' && method === 'PATCH') {
        const patch = (body ?? {}) as Record<string, unknown>;
        return reply({ shopper: { ...FAKE_SHOPPER, ...patch } });
      }

      if (path === '/runners' && method === 'POST') {
        const input = (body ?? {}) as { name?: string; phone?: string };
        return reply(
          {
            runner: { id: 'runner-1', name: input.name, phone: '+447700900101' },
            token: 'runner-token',
          },
          201,
        );
      }

      // A Runner's documents: what is still needed shrinks as each one is sent.
      if (path === '/runners/me/documents') {
        const needed = [
          { kind: 'face_photo', name: 'A photo of your face' },
          { kind: 'right_to_work', name: 'Your right to work in the UK' },
          { kind: 'dbs', name: 'Your DBS certificate' },
        ].filter((item) => !runnerDocumentsSent.includes(item.kind));
        if (method === 'POST') {
          const sent = body as { kind: string };
          runnerDocumentsSent.push(sent.kind);
          return reply(
            {
              documents: [],
              stillNeeded: needed.filter((item) => item.kind !== sent.kind),
              message: 'Thank you. We will check it and let you know.',
            },
            201,
          );
        }
        return reply({ documents: [], stillNeeded: needed });
      }

      // The face comparison, only with the Runner's own tick (ruling 74).
      if (path === '/runners/me/face-match-consent') {
        const { agree } = body as { agree: boolean };
        return reply({
          faceMatchConsent: agree,
          message: agree
            ? 'Thank you. Your face photo may be compared with the photo on your ID.'
            : 'Understood. A person will compare your photos instead.',
        });
      }

      if (path === '/shoppers') {
        return reply({ shopper: FAKE_SHOPPER, token: 'new-token' }, 201);
      }

      if (path === '/payment-methods' && method === 'GET') {
        return reply({ paymentMethods: options.paymentMethods ?? [] });
      }

      if (path === '/payment-methods' && method === 'POST') {
        return reply({ paymentMethod: FAKE_CARD, message: 'Saved. The card ending 4242.' }, 201);
      }

      if (path === '/orders/current') return reply({ order: null });

      if (path === '/orders' && method === 'POST') {
        if (options.orderError) {
          return reply({ error: { message: options.orderError } }, 400);
        }
        const requiresAction = options.orderRequiresAction ?? false;
        return reply(
          {
            order: {
              id: 'order-1',
              status: requiresAction ? 'confirmed' : 'paid',
              goodsEstimatePence: 214,
              feePence: 800,
              totalEstimatePence: 1014,
            },
            payment: {
              id: 'pi_1',
              status: requiresAction ? 'requires_action' : 'succeeded',
              clientSecret: 'pi_1_secret',
              requiresAction,
            },
            message: requiresAction
              ? 'Your bank wants to check it is really you. Nothing has been taken yet.'
              : 'Thank you. Your order is on its way to a Runner. We have taken £10.14.',
          },
          201,
        );
      }

      return reply({ error: { message: `Nothing stubbed for ${method} ${path}` } }, 404);
    }),
  );

  return recorded;
}

/** Kept for the screens that only ever read the catalogue. */
export function stubCatalogueFetch(): void {
  stubApi();
}
