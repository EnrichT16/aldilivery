/**
 * Environment. Read once, validated once, and never read from `process.env` again anywhere
 * else in the codebase.
 *
 * Nothing here has a real secret as a default. Where a secret is missing the server either
 * refuses to start, in production, or falls back to a clearly labelled rehearsal mode that
 * moves no money.
 */

import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { config as loadDotenv } from 'dotenv';

import { ukPhone } from './lib/phone.js';

/**
 * Find the `.env` to read, searching upward from this file.
 *
 * `dotenv` on its own looks in the current working directory, and the working directory is
 * wherever the process happened to be started. `pnpm --filter @aldilivery/api dev` starts it
 * inside `packages/api`, so the `.env` at the top of the repository — the one `.env.example`
 * sits beside and tells you to copy — was never read at all.
 *
 * That went unnoticed for a long time because every value in `.env.example` is a placeholder,
 * and a placeholder produces exactly what no value at all produces: the in-memory store,
 * rehearsal payments, localhost origins. The defaults hid it perfectly. It surfaced the first
 * time somebody put a real Stripe key in that file and the server carried on saying
 * `paymentsMode: rehearsal`.
 *
 * So the search starts from this module rather than from the working directory, and walks up.
 * The nearest `.env` wins, which means a `packages/api/.env` still overrides the shared one if
 * anybody wants that. The walk stops at the workspace root and never goes above it, because a
 * stray `.env` in a home directory belongs to somebody else's project, not to this one.
 */
export function findDotenvFile(startDirectory: string): string | undefined {
  let directory = startDirectory;

  for (;;) {
    const candidate = join(directory, '.env');
    if (existsSync(candidate)) return candidate;

    // The workspace root is the last place worth looking.
    if (existsSync(join(directory, 'pnpm-workspace.yaml'))) return undefined;

    const parent = dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}

export type DataBackend = 'postgres' | 'memory';

export interface Env {
  nodeEnv: 'development' | 'test' | 'production';
  isProduction: boolean;
  host: string;
  port: number;
  /**
   * Which browser origins may call this API. A single origin, a comma separated list, or
   * `*` for anything, which is only ever sensible in development and in the tests.
   *
   * During a change of address, list both: the new one first, then the old. Every origin in
   * the list works; see `primaryOrigin` for which one the server calls its own.
   */
  allowedOrigins: string[];
  /**
   * The site's own address, where the server has to name one: the line in a sign-in text
   * that lets a phone fill the code in, and the contact given to the push services. The first
   * origin in `ALLOWED_ORIGIN`, other than `*`. Until 28 Sep 2026 this was only set when there
   * was exactly one origin, so listing the new domain alongside the old one would quietly
   * have switched both of those off.
   */
  primaryOrigin: string | undefined;
  storeConfigPath: string | undefined;
  dataBackend: DataBackend;
  databaseUrl: string | undefined;
  stripeSecretKey: string | undefined;
  /**
   * The key Stripe.js uses in the browser. Public by design — it is in the page source of
   * every site that takes a card — so it is served from `/config` rather than kept secret.
   * Without it the browser cannot turn a card into a payment method, so no card can be
   * saved, and the card screen says so plainly instead of failing at the last moment.
   */
  stripePublishableKey: string | undefined;
  stripeWebhookSecret: string | undefined;
  /**
   * Seals the bank details given for referral earnings (ruling 108): 32 random bytes as base64.
   * Without it nobody can give bank details, and is told so; a voucher still works.
   */
  referralBankKey: string | undefined;
  /**
   * The Runner spending card from Stripe Issuing (Anthony, 9 October 2026). Off unless
   * STRIPE_ISSUING_ENABLED is exactly "true": Issuing must first be switched on for the Stripe
   * account. While off, Runners pay with their own card and are paid back (ruling 55).
   */
  stripeIssuingEnabled: boolean;
  authTokenSecret: string;
  /**
   * How long a Shopper's or Runner's sign-in lasts. Below 720 (thirty days) it is ignored and
   * 720 used, with a warning at start, unless `allowShortSessions` (ruling 88).
   */
  authTokenTtlHours: number;
  /** `ALLOW_SHORT_SESSIONS=on`: a figure below thirty days is meant, so it is used. */
  allowShortSessions: boolean;
  otpLength: number;
  otpTtlSeconds: number;
  /** `log` writes the code to the server log, for development. `sms` sends it with Twilio. */
  otpDelivery: 'log' | 'sms';
  /**
   * Lets a person or a script call the routes that belong to the server itself. Optional:
   * without it those routes refuse everybody. See `requireStaff` in app.ts.
   */
  staffKey: string | undefined;
  /** Twilio, for sending sign-in codes. All three, or none. */
  twilioAccountSid: string | undefined;
  twilioAuthToken: string | undefined;
  /** A `+44…` number, a Messaging Service `MG…`, or a sender name of at most eleven characters, such as `OziDelivery`. */
  twilioFrom: string | undefined;
  /**
   * A Twilio number that can make calls, in +44 form, for codes spoken by an automatic phone
   * call to a landline. A sender name cannot make a call, so this is separate from TWILIO_FROM.
   */
  twilioVoiceFrom: string | undefined;
  /**
   * Web Push, for telling a Shopper their Runner has a question when the page is closed. A key
   * pair made once with `npx web-push generate-vapid-keys`; both, or none. The public half is
   * served from `/config`, as it must be: the browser needs it to subscribe.
   */
  vapidPublicKey: string | undefined;
  vapidPrivateKey: string | undefined;
  /** Who the push services can contact about our messages: `mailto:` or an `https:` address. */
  vapidSubject: string | undefined;
  /**
   * LiveKit, for the in-app calls (Section F): the `wss://` address of the project, and its API
   * key and secret. All three, or none; with none, calls are not switched on.
   */
  livekitUrl: string | undefined;
  livekitApiKey: string | undefined;
  livekitApiSecret: string | undefined;
  /** LiveKit's outbound SIP trunk to the Twilio number, `ST_…`, for ringing a telephone (ruling 46). */
  livekitSipTrunkId: string | undefined;
  /** The owner's mobile, texted when a bank transfer order needs checking (ruling 50). */
  ownerAlertPhone: string | undefined;
  /** Where "speak to a person" on the telephone line is put through to, +44 form (ruling 51). */
  humanLinePhone: string | undefined;
  /**
   * Oluoma Voice, which Ozi speaks and hears through (ruling 53): where it runs, and this
   * product's key for it. Both, or none; with none, the app uses the phone's own speech. The
   * key stays on this server: browsers get five-minute tokens made from it.
   */
  oluomaVoiceUrl: string | undefined;
  oluomaVoiceKey: string | undefined;
  /**
   * The language model behind Ozi (ruling 69): the provider's API key, and which model.
   * Without the key the model is off and the phrase book and parser work alone. The key stays
   * on this server.
   */
  languageModelKey: string | undefined;
  languageModelName: string | undefined;
  /**
   * The model Ozi uses when the owner speaks (Anthony, 31 October 2026): the newest Opus
   * (ruling 86) unless OWNER_LANGUAGE_MODEL names another. Everybody else stays on
   * LANGUAGE_MODEL.
   */
  ownerLanguageModelName: string | undefined;
  /**
   * The demo sign-in for app store reviewers (ruling 60): one telephone number that accepts one
   * fixed code without a text. Both, or it is off. The code is a secret: environment only, never
   * in the repository and never in a log.
   */
  demoSignInPhone: string | undefined;
  demoSignInCode: string | undefined;
  /**
   * The business mailbox Ozi reads (ruling 76), on the company's existing mail host: the IMAP
   * server, its port (993, over TLS, unless given), and the mailbox's own sign-in, which is the
   * full email address and its password. The password is a secret: environment only, never in
   * the repository and never in a log. Off unless the host, user and password are all real.
   */
  emailImapHost: string | undefined;
  emailImapPort: number;
  emailImapUser: string | undefined;
  emailImapPassword: string | undefined;
  /** The same host's outgoing server, only for replies; the same user and password. */
  emailSmtpHost: string | undefined;
  emailSmtpPort: number;
  /** Answer simple customer questions by email without the owner. Off unless exactly "on". */
  emailAutoReply: boolean;
  /**
   * What Ozi calls the first mailbox aloud (ruling 85), EMAIL_LABEL, such as "your own address";
   * "the business mailbox" unless given.
   */
  emailLabel: string | undefined;
  /**
   * Mailboxes 2 to 5 (ruling 85, 31 October 2026): EMAIL_2_IMAP_HOST, EMAIL_2_IMAP_USER,
   * EMAIL_2_IMAP_PASSWORD, EMAIL_2_LABEL and EMAIL_2_SMTP_HOST, and so on up to EMAIL_5_. Each
   * is used only when its host, user and password are all real values. A Gmail address works
   * with imap.gmail.com and an app password. The passwords are never logged.
   */
  extraMailboxes: ExtraMailboxEnv[];
  /**
   * Where staff call recordings are kept (ruling 77): any S3-compatible storage, such as
   * DigitalOcean Spaces. The endpoint (`lon1.digitaloceanspaces.com`), the bucket, the access
   * key, its secret and the region. The secret is environment only and never logged. Without all
   * five, calls still work and the log says "not recorded: recording storage not set up".
   */
  recordingS3Endpoint: string | undefined;
  recordingS3Bucket: string | undefined;
  recordingS3Key: string | undefined;
  recordingS3Secret: string | undefined;
  recordingS3Region: string | undefined;
  /**
   * Where partners' product photos are kept (ruling 96): DigitalOcean Spaces, or any
   * S3-compatible storage. The access key, its secret, the bucket (the Space's name), the region
   * (`lon1`), the endpoint (`lon1.digitaloceanspaces.com`) and, optionally, the CDN address photos
   * are served from. The secret is environment only and never logged. Without the first five,
   * photos are kept in the database, and nothing breaks.
   */
  spacesKey: string | undefined;
  spacesSecret: string | undefined;
  spacesBucket: string | undefined;
  spacesRegion: string | undefined;
  spacesEndpoint: string | undefined;
  spacesCdnUrl: string | undefined;
  /**
   * Fill an empty catalogue at startup. On by default, because a deployed service with
   * no catalogue looks broken. Set `SEED_ON_START=false` once the catalogue comes from
   * somewhere else.
   */
  seedOnStart: boolean;
}

/** The port a platform-supplied `PORT` would have to beat. Used in production too. */
export const DEFAULT_PORT = 8080;

const PLACEHOLDER_MARKERS = ['placeholder', 'change_me', 'replace_with'];

function looksLikePlaceholder(value: string | undefined): boolean {
  if (!value) return true;
  const lowered = value.toLowerCase();
  return PLACEHOLDER_MARKERS.some((marker) => lowered.includes(marker));
}

/** One numbered mailbox, EMAIL_2_ to EMAIL_5_ (ruling 85). */
export interface ExtraMailboxEnv {
  number: number;
  imapHost: string;
  imapPort: number;
  user: string;
  password: string;
  /** Said aloud, such as "the Gmail". */
  label: string | undefined;
  smtpHost: string | undefined;
  smtpPort: number;
  autoReply: boolean;
}

/** The numbered mailboxes that are fully set: host, user and password all real. */
export function extraMailboxesFrom(source: NodeJS.ProcessEnv): ExtraMailboxEnv[] {
  const found: ExtraMailboxEnv[] = [];
  for (let number = 2; number <= 5; number += 1) {
    const key = (name: string): string | undefined => source[`EMAIL_${number}_${name}`];
    const imapHost = realValue(key('IMAP_HOST')?.trim() || undefined);
    const user = realValue(key('IMAP_USER')?.trim() || undefined);
    const password = realValue(key('IMAP_PASSWORD') || undefined);
    if (!imapHost || !user || !password) continue;
    found.push({
      number,
      imapHost,
      imapPort: integer(key('IMAP_PORT'), 993),
      user,
      password,
      label: realValue(key('LABEL')?.trim() || undefined),
      smtpHost: realValue(key('SMTP_HOST')?.trim() || undefined),
      smtpPort: integer(key('SMTP_PORT'), 465),
      autoReply: key('AUTO_REPLY')?.trim().toLowerCase() === 'on',
    });
  }
  return found;
}

/** A value we can actually use, or nothing. A placeholder is nothing. */
function realValue(value: string | undefined): string | undefined {
  return looksLikePlaceholder(value) ? undefined : value;
}

/**
 * A Twilio sender, tidied. A number typed the British way, `07700 900123` or `+44 7700 900123`,
 * becomes `+447700900123`, which is the only form Twilio accepts; without this a space or a
 * leading 0 in the dashboard made every text fail with Twilio 21212 (16 October 2026). A
 * Messaging Service `MG…` and a sender name such as `OziDelivery` are left as they are.
 */
export function senderValue(value: string | undefined): string | undefined {
  const sender = realValue(value)?.trim();
  if (!sender) return undefined;
  if (/^MG[0-9a-f]{32}$/i.test(sender)) return sender;
  const digits = sender.replace(/[\s().-]/g, '');
  if (!/^\+?\d{10,15}$/.test(digits)) return sender;
  if (digits.startsWith('+')) return digits;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  if (digits.startsWith('0')) return `+44${digits.slice(1)}`;
  return `+${digits}`;
}

function integer(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) ? parsed : fallback;
}

function originList(value: string | undefined, fallback: string): string[] {
  const raw = value?.trim() ? value : fallback;
  return raw
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter((origin) => origin.length > 0);
}

export function readEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // Never overrides a variable the platform has already set: on DigitalOcean there is no
  // .env at all and everything comes from the real environment.
  const envFile = findDotenvFile(dirname(fileURLToPath(import.meta.url)));
  loadDotenv(envFile ? { path: envFile } : {});

  const nodeEnv = (source['NODE_ENV'] ?? 'development') as Env['nodeEnv'];
  const isProduction = nodeEnv === 'production';

  const stripeSecretKey = realValue(source['STRIPE_SECRET_KEY']);
  const stripePublishableKey = realValue(source['STRIPE_PUBLISHABLE_KEY']);
  const stripeWebhookSecret = realValue(source['STRIPE_WEBHOOK_SECRET']);
  const databaseUrl = realValue(source['DATABASE_URL']);

  const authTokenSecret = source['AUTH_TOKEN_SECRET'];
  if (isProduction && looksLikePlaceholder(authTokenSecret)) {
    throw new Error(
      'AUTH_TOKEN_SECRET is missing or still the placeholder. Set a real one before running in production.',
    );
  }
  // Fail fast, and say which one. A production server that starts without these would take
  // an order it cannot charge for, or accept a webhook it cannot prove came from Stripe.
  if (isProduction && !stripeSecretKey) {
    throw new Error(
      'STRIPE_SECRET_KEY is missing. The server will not run in production without it.',
    );
  }
  if (isProduction && !stripeWebhookSecret) {
    throw new Error(
      'STRIPE_WEBHOOK_SECRET is missing. The server will not run in production without it, because an unverified webhook is not an event.',
    );
  }
  if (isProduction && !databaseUrl) {
    throw new Error(
      'DATABASE_URL is missing. The server will not run in production on the in-memory store, because everything in it is lost when the process stops.',
    );
  }

  const allowedOrigins = originList(
    source['ALLOWED_ORIGIN'] ?? source['WEB_ORIGIN'],
    'http://localhost:5173',
  );

  const requestedBackend = source['DATA_BACKEND'];
  const dataBackend: DataBackend =
    databaseUrl && requestedBackend !== 'memory' ? 'postgres' : 'memory';

  return {
    nodeEnv,
    isProduction,
    host: source['HOST'] ?? source['API_HOST'] ?? '0.0.0.0',
    // `PORT` is what a platform sets. `API_PORT` is kept for anyone whose .env still has it.
    port: integer(source['PORT'] ?? source['API_PORT'], DEFAULT_PORT),
    allowedOrigins,
    primaryOrigin: allowedOrigins.find((origin) => origin !== '*'),
    storeConfigPath: source['STORE_CONFIG_PATH'],
    dataBackend,
    databaseUrl,
    stripeSecretKey,
    stripePublishableKey,
    stripeWebhookSecret,
    referralBankKey: realValue(source['REFERRAL_BANK_KEY']),
    stripeIssuingEnabled: source['STRIPE_ISSUING_ENABLED'] === 'true',
    authTokenSecret: authTokenSecret ?? 'development-only-secret-not-for-production',
    authTokenTtlHours: integer(source['AUTH_TOKEN_TTL_HOURS'], 720),
    allowShortSessions: source['ALLOW_SHORT_SESSIONS']?.trim().toLowerCase() === 'on',
    otpLength: integer(source['OTP_LENGTH'], 6),
    otpTtlSeconds: integer(source['OTP_TTL_SECONDS'], 600),
    otpDelivery: source['OTP_DELIVERY'] === 'sms' ? 'sms' : 'log',
    staffKey: realValue(source['STAFF_API_KEY']),
    twilioAccountSid: realValue(source['TWILIO_ACCOUNT_SID']),
    twilioAuthToken: realValue(source['TWILIO_AUTH_TOKEN']),
    twilioFrom: senderValue(source['TWILIO_FROM']),
    twilioVoiceFrom: senderValue(source['TWILIO_VOICE_FROM']),
    vapidPublicKey: realValue(source['VAPID_PUBLIC_KEY']),
    vapidPrivateKey: realValue(source['VAPID_PRIVATE_KEY']),
    vapidSubject: realValue(source['VAPID_SUBJECT']),
    livekitUrl: realValue(source['LIVEKIT_URL']),
    livekitApiKey: realValue(source['LIVEKIT_API_KEY']),
    livekitApiSecret: realValue(source['LIVEKIT_API_SECRET']),
    livekitSipTrunkId: realValue(source['LIVEKIT_SIP_TRUNK_ID']),
    // Written any usual way ("07…", "+44 7…", with spaces): Twilio needs it in +44 form.
    ownerAlertPhone: ((raw) => (raw ? (ukPhone(raw) ?? raw) : undefined))(
      realValue(source['OWNER_ALERT_PHONE']),
    ),
    humanLinePhone: realValue(source['HUMAN_LINE_PHONE']),
    oluomaVoiceUrl: realValue(source['OLUOMA_VOICE_URL']),
    oluomaVoiceKey: realValue(source['OLUOMA_VOICE_KEY']),
    languageModelKey: realValue(source['LANGUAGE_MODEL_KEY']),
    languageModelName: realValue(source['LANGUAGE_MODEL']?.trim() || undefined),
    ownerLanguageModelName: realValue(source['OWNER_LANGUAGE_MODEL']?.trim() || undefined),
    demoSignInPhone: realValue(source['DEMO_SIGNIN_PHONE']?.trim() || undefined),
    demoSignInCode: realValue(source['DEMO_SIGNIN_CODE']?.trim() || undefined),
    emailImapHost: realValue(source['EMAIL_IMAP_HOST']?.trim() || undefined),
    emailImapPort: integer(source['EMAIL_IMAP_PORT'], 993),
    emailImapUser: realValue(source['EMAIL_IMAP_USER']?.trim() || undefined),
    emailImapPassword: realValue(source['EMAIL_IMAP_PASSWORD'] || undefined),
    emailSmtpHost: realValue(source['EMAIL_SMTP_HOST']?.trim() || undefined),
    emailSmtpPort: integer(source['EMAIL_SMTP_PORT'], 465),
    emailAutoReply: source['EMAIL_AUTO_REPLY']?.trim().toLowerCase() === 'on',
    emailLabel: realValue(source['EMAIL_LABEL']?.trim() || undefined),
    extraMailboxes: extraMailboxesFrom(source),
    recordingS3Endpoint: realValue(source['RECORDING_S3_ENDPOINT']?.trim() || undefined),
    recordingS3Bucket: realValue(source['RECORDING_S3_BUCKET']?.trim() || undefined),
    recordingS3Key: realValue(source['RECORDING_S3_KEY']?.trim() || undefined),
    recordingS3Secret: realValue(source['RECORDING_S3_SECRET'] || undefined),
    recordingS3Region: realValue(source['RECORDING_S3_REGION']?.trim() || undefined),
    spacesKey: realValue(source['SPACES_KEY']?.trim() || undefined),
    spacesSecret: realValue(source['SPACES_SECRET'] || undefined),
    spacesBucket: realValue(source['SPACES_BUCKET']?.trim() || undefined),
    spacesRegion: realValue(source['SPACES_REGION']?.trim() || undefined),
    spacesEndpoint: realValue(source['SPACES_ENDPOINT']?.trim() || undefined),
    spacesCdnUrl: realValue(source['SPACES_CDN_URL']?.trim() || undefined),
    seedOnStart: source['SEED_ON_START'] !== 'false',
  };
}
