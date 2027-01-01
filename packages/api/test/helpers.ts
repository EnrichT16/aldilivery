/**
 * Building a whole, real API for a test.
 *
 * No database, no network, no Stripe account and no wall clock. Everything the application
 * needs is injected, so the tests below prove the rules against the same code that runs in
 * production rather than against a simplified stand-in.
 */

import type { FastifyInstance } from 'fastify';
import { loadStoreConfig } from '@aldilivery/core/node';
import { RUNNER_AGREEMENT_VERSION, type StoreConfig } from '@aldilivery/core';

import { buildApp } from '../src/app.js';
import { memoryRepository } from '../src/data/memory.js';
import type { Repository } from '../src/data/repository.js';
import type { Env } from '../src/env.js';
import {
  rehearsalGateway,
  type PaymentsGateway,
  type RehearsalGateway,
} from '../src/lib/payments.js';
import type { CallRecorder } from '../src/lib/call-recording.js';
import type { PhotoStore } from '../src/lib/photo-store.js';
import type { CallProvider } from '../src/lib/livekit.js';
import type { OziBrain } from '../src/lib/language-model.js';
import type { OpenPricesLookup } from '../src/lib/open-prices.js';
import type { VoiceEngineLink } from '../src/lib/oluoma-voice.js';
import type { SendPush } from '../src/lib/push.js';
import type { PlaceCall } from '../src/lib/twilio-voice.js';
import type { PostcodeLookup } from '../src/lib/postcodes.js';
import type { MailboxLink } from '../src/lib/mailbox.js';

export const TEST_SECRET = 'test-secret-that-is-long-enough-for-hmac';

export const testEnv: Env = {
  languageModelKey: undefined,
  languageModelName: undefined,
  ownerLanguageModelName: undefined,
  nodeEnv: 'test',
  isProduction: false,
  host: '127.0.0.1',
  port: 0,
  allowedOrigins: ['*'],
  primaryOrigin: undefined,
  storeConfigPath: undefined,
  dataBackend: 'memory',
  databaseUrl: undefined,
  stripeSecretKey: undefined,
  stripePublishableKey: undefined,
  stripeWebhookSecret: undefined,
  referralBankKey: undefined,
  stripeIssuingEnabled: false,
  authTokenSecret: TEST_SECRET,
  // Long, because several tests move the clock weeks forward to reach a recurring order.
  authTokenTtlHours: 24 * 365,
  allowShortSessions: false,
  otpLength: 6,
  otpTtlSeconds: 600,
  otpDelivery: 'log',
  staffKey: 'test-staff-key',
  twilioAccountSid: undefined,
  twilioAuthToken: undefined,
  twilioFrom: undefined,
  twilioVoiceFrom: undefined,
  vapidPublicKey: undefined,
  vapidPrivateKey: undefined,
  vapidSubject: undefined,
  livekitUrl: undefined,
  livekitApiKey: undefined,
  livekitApiSecret: undefined,
  livekitSipTrunkId: undefined,
  ownerAlertPhone: undefined,
  humanLinePhone: undefined,
  oluomaVoiceUrl: undefined,
  oluomaVoiceKey: undefined,
  demoSignInPhone: undefined,
  demoSignInCode: undefined,
  emailImapHost: undefined,
  emailImapPort: 993,
  emailImapUser: undefined,
  emailImapPassword: undefined,
  emailSmtpHost: undefined,
  emailSmtpPort: 465,
  emailAutoReply: false,
  emailLabel: undefined,
  extraMailboxes: [],
  recordingS3Endpoint: undefined,
  recordingS3Bucket: undefined,
  recordingS3Key: undefined,
  recordingS3Secret: undefined,
  recordingS3Region: undefined,
  spacesKey: undefined,
  spacesSecret: undefined,
  spacesBucket: undefined,
  spacesRegion: undefined,
  spacesEndpoint: undefined,
  spacesCdnUrl: undefined,
  seedOnStart: true,
};

/** What the server's own routes need — offering and paying out. See `requireStaff`. */
export const STAFF = { 'x-staff-key': 'test-staff-key' };

export interface TestHarness {
  app: FastifyInstance;
  repository: Repository;
  payments: RehearsalGateway;
  config: StoreConfig;
  /** The clock the application sees. Move it with `setNow`. */
  setNow: (at: Date) => void;
  now: () => Date;
  /** Codes handed to `deliverCode`, most recent last. */
  deliveredCodes: Array<{ phone: string; code: string }>;
  /** Codes spoken by an automatic phone call, most recent last. */
  calledCodes: Array<{ phone: string; code: string }>;
  close: () => Promise<void>;
}

export interface TestAppOptions {
  /**
   * A gateway other than the rehearsal one. Used to reproduce what Stripe really does when
   * a bank wants the Shopper to authenticate, which the rehearsal gateway never does
   * because it always answers `succeeded`.
   */
  payments?: PaymentsGateway;
  /** How sign-in codes go out. `log` unless a test says otherwise. */
  codeDelivery?: 'sms' | 'log' | 'off';
  /** How codes by phone call go out. `log` unless a test says otherwise. */
  callDelivery?: 'call' | 'log' | 'off';
  /** Offer orders to Runners automatically, as the real server does. Off unless asked for. */
  autoOffer?: boolean;
  /** Pay Runners at delivery, as the real server does. Off unless asked for. */
  autoPayout?: boolean;
  /** In place of recording codes: used to make sending fail. */
  deliverCode?: (phone: string, code: string) => Promise<void>;
  /** The voice payment ceiling, in pence, when a test needs one other than the configured one. */
  voicePaymentCeilingPence?: number;
  /** Texts to an account's own phone, for notices such as the home address changing. */
  sendText?: (to: string, body: string) => Promise<void>;
  /** Web Push. Off unless a test hands in a stand-in sender. */
  sendPush?: SendPush;
  /** LiveKit. Off unless a test hands in a stand-in. */
  calls?: CallProvider;
  /** Oluoma Voice. Off unless a test hands in a stand-in. */
  voice?: VoiceEngineLink;
  /** The language model behind Ozi (ruling 69). Off unless a test hands in a stand-in. */
  brain?: OziBrain;
  /** The open price database (ruling 72). Off unless a test hands in a stand-in. */
  openPrices?: OpenPricesLookup;
  /**
   * The smallest grocery order as configured (ruling 107). Off unless a test asks: most tests
   * order one pint of milk, and are about something else. minimum-order.test.ts turns it on.
   */
  minimumOrder?: boolean;
  /** Customer referral earnings (ruling 108) switched on. Off, as configured, unless asked. */
  referralEarnings?: boolean;
  /** Settings that differ from `testEnv`, such as a Twilio Auth Token. */
  env?: Partial<Env>;
  /** Ringing someone from our Twilio number. Off unless a test hands in a stand-in. */
  placeCall?: PlaceCall;
  /** Recording staff calls (ruling 77). Off unless a test hands in a stand-in. */
  recorder?: CallRecorder;
  /** Where product photos go (ruling 96). The database unless a test hands in a stand-in. */
  photoStore?: PhotoStore;
  /** Postcodes into places (30 October 2026). Off unless a test hands in a stand-in: no network. */
  findPostcode?: PostcodeLookup;
  /** The mailboxes, for the owner's reply by voice (ruling 85). None unless a test hands them in. */
  mailboxes?: MailboxLink[];
}

export async function buildTestApp(
  startAt = new Date('2026-09-09T09:00:00.000Z'),
  options: TestAppOptions = {},
): Promise<TestHarness> {
  const asConfigured = loadStoreConfig();
  const loaded: StoreConfig = {
    ...asConfigured,
    fees: {
      ...asConfigured.fees,
      minimumOrderPence: options.minimumOrder ? asConfigured.fees.minimumOrderPence : 0,
    },
    referrals: {
      ...asConfigured.referrals,
      earnings: {
        ...asConfigured.referrals.earnings,
        enabled: options.referralEarnings ?? false,
      },
    },
  };
  const config =
    options.voicePaymentCeilingPence === undefined
      ? loaded
      : { ...loaded, voice: { paymentCeilingPence: options.voicePaymentCeilingPence } };
  const payments = (options.payments ?? rehearsalGateway()) as RehearsalGateway;
  const deliveredCodes: Array<{ phone: string; code: string }> = [];
  const calledCodes: Array<{ phone: string; code: string }> = [];

  let currentTime = startAt;
  const now = (): Date => currentTime;
  // The repository keeps the application's time, so a test that moves the clock is believed.
  const repository = memoryRepository({ now });

  const app = await buildApp({
    config,
    repository,
    payments,
    env: { ...testEnv, ...options.env },
    // Pinned so the tests never shell out to git, and never depend on which commit is
    // checked out. `resolveGitCommit` itself is proved separately, in health.test.ts.
    gitCommit: null,
    now,
    codeDelivery: options.codeDelivery ?? 'log',
    callDelivery: options.callDelivery ?? 'log',
    callCode: async (phone, code) => {
      calledCodes.push({ phone, code });
    },
    autoOffer: options.autoOffer ?? false,
    autoPayout: options.autoPayout ?? false,
    ...(options.sendPush ? { sendPush: options.sendPush, pushPublicKey: 'test-public-key' } : {}),
    ...(options.sendText ? { sendText: options.sendText } : {}),
    ...(options.calls ? { calls: options.calls } : {}),
    ...(options.voice ? { voice: options.voice } : {}),
    ...(options.brain ? { brain: options.brain } : {}),
    ...(options.openPrices ? { openPrices: options.openPrices } : {}),
    ...(options.placeCall ? { placeCall: options.placeCall } : {}),
    ...(options.recorder ? { recorder: options.recorder } : {}),
    ...(options.photoStore ? { photoStore: options.photoStore } : {}),
    ...(options.findPostcode ? { findPostcode: options.findPostcode } : {}),
    ...(options.mailboxes ? { mailboxes: options.mailboxes } : {}),
    deliverCode:
      options.deliverCode ??
      (async (phone, code) => {
        deliveredCodes.push({ phone, code });
      }),
  });

  await app.ready();

  return {
    app,
    repository,
    payments,
    config,
    now,
    setNow: (at: Date) => {
      currentTime = at;
    },
    deliveredCodes,
    calledCodes,
    close: async () => {
      await app.close();
    },
  };
}

/** An everyday basket, plus the one age restricted row that must never be sellable. */
export async function seedCatalogue(repository: Repository): Promise<{
  milk: string;
  bread: string;
  beans: string;
  wine: string;
  penny: string;
}> {
  const milk = await repository.catalogue.create({
    name: 'Semi skimmed milk, 2 pints',
    category: 'Dairy',
    estimatedPricePence: 125,
    source: 'community',
  });
  const bread = await repository.catalogue.create({
    name: 'White sliced bread, 800g',
    category: 'Bakery',
    estimatedPricePence: 89,
    source: 'community',
  });
  const beans = await repository.catalogue.create({
    name: 'Baked beans, 415g',
    category: 'Cupboard',
    estimatedPricePence: 45,
    source: 'community',
  });
  const wine = await repository.catalogue.create({
    name: 'Bottle of red wine, 75cl',
    category: 'Alcohol',
    estimatedPricePence: 549,
    ageRestricted: true,
    source: 'community',
  });
  // Rule Four: there is no minimum spend, so a one penny item must be orderable.
  const penny = await repository.catalogue.create({
    name: 'A single penny sweet',
    category: 'Cupboard',
    estimatedPricePence: 1,
    source: 'community',
  });

  return { milk: milk.id, bread: bread.id, beans: beans.id, wine: wine.id, penny: penny.id };
}

export interface SignedInShopper {
  shopperId: string;
  token: string;
  paymentMethodId: string;
  authHeader: { authorization: string };
}

export async function signUpShopper(
  harness: TestHarness,
  overrides: { displayName?: string; phone?: string; doorstepProtocol?: string } = {},
): Promise<SignedInShopper> {
  const response = await harness.app.inject({
    method: 'POST',
    url: '/shoppers',
    payload: {
      displayName: overrides.displayName ?? 'Margaret',
      phone: overrides.phone ?? '+447700900001',
      doorstepProtocol: overrides.doorstepProtocol ?? 'Knock loudly and wait.',
    },
  });
  if (response.statusCode !== 201) {
    throw new Error(`Could not sign up a Shopper: ${response.body}`);
  }
  const body = response.json() as { shopper: { id: string }; token: string };
  const authHeader = { authorization: `Bearer ${body.token}` };

  const card = await harness.app.inject({
    method: 'POST',
    url: '/payment-methods',
    headers: authHeader,
    payload: { stripePaymentMethodId: 'pm_test_visa', lastFour: '4242', region: 'UK' },
  });
  if (card.statusCode !== 201) {
    throw new Error(`Could not save a payment method: ${card.body}`);
  }
  const cardBody = card.json() as { paymentMethod: { id: string } };

  return {
    shopperId: body.shopper.id,
    token: body.token,
    paymentMethodId: cardBody.paymentMethod.id,
    authHeader,
  };
}

export interface SignedInRunner {
  runnerId: string;
  token: string;
  authHeader: { authorization: string };
}

export async function signUpRunner(
  harness: TestHarness,
  overrides: {
    name?: string;
    phone?: string;
    verified?: boolean;
    /** Agreed to the Runner agreement at sign-up (ruling 55). True unless a test says not. */
    agreed?: boolean;
    latitude?: number;
    longitude?: number;
    /** Where they live, which gives their area (30 October 2026). Medway unless a test says. */
    homePostcode?: string;
  } = {},
): Promise<SignedInRunner> {
  const response = await harness.app.inject({
    method: 'POST',
    url: '/runners',
    payload: {
      name: overrides.name ?? 'Tomasz',
      phone: overrides.phone ?? '+447700900101',
      vehicleType: 'car',
      stripeConnectedAccountId: 'acct_test_runner',
      adult: true,
      homePostcode: overrides.homePostcode ?? 'ME7 1AA',
      ...(overrides.agreed === false
        ? {}
        : { agreement: { accepted: true, version: RUNNER_AGREEMENT_VERSION, channel: 'button' } }),
    },
  });
  if (response.statusCode !== 201) {
    throw new Error(`Could not sign up a Runner: ${response.body}`);
  }
  const body = response.json() as { runner: { id: string }; token: string };

  // Checks are done by a person, not by an API call, so the test sets them directly.
  if (overrides.verified !== false) {
    await harness.repository.runners.update(body.runner.id, {
      rightToWorkVerified: true,
      criminalRecordCheckVerified: true,
      // They registered with a car, so an approved one has had both checked.
      drivingLicenceVerified: true,
      motorInsuranceUntil: new Date('2099-12-31T00:00:00.000Z'),
      // Every check before a job includes the face photo (30 October 2026).
      facePhotoAcceptedAt: harness.now(),
      available: true,
      latitude: overrides.latitude ?? 52.4862,
      longitude: overrides.longitude ?? -1.8904,
      // Their phone has just said where they are.
      locationAt: harness.now(),
    });
  }

  return {
    runnerId: body.runner.id,
    token: body.token,
    authHeader: { authorization: `Bearer ${body.token}` },
  };
}
