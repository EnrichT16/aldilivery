/**
 * Registration, the account itself, and deletion.
 *
 * Deletion never deletes. It sets a date, seven days out, and the account sits in a recycle
 * bin until then. People change their minds, people press the wrong thing, and people are
 * sometimes talked into pressing it by someone else. A week is cheap insurance.
 */

import type { FastifyInstance } from 'fastify';
import { formatPence, RUNNER_PAYMENT_PENCE, tidyPostcode } from '@aldilivery/core';
import { z } from 'zod';

import { phoneConfirmedAtSignUp, requireSession, type AppContext, type Session } from '../app.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../errors.js';
import { NOT_A_UK_NUMBER, ukPhone } from '../lib/phone.js';
import { newReferralCode } from '../lib/referral.js';
import { pastHalfLife, sessionClaimsNow, sessionTtlHours } from '../lib/sessions.js';
import { hashCode, signSession, suggestHandle, verifyPhoneProof } from '../lib/tokens.js';
import { locateLater } from '../services/areas.js';
import { sweepOffers } from '../services/dispatch.js';
import {
  activePlan,
  allowancePlanFor,
  deliveryPlanFor,
  orderNumberThisMonth,
  freeMonthEnd,
  hasMembershipExtras,
  hasPlusExtras,
  inFreeMonth,
} from '../services/plans.js';
import { agreementRecord, agreementSchema, hasAgreed } from '../services/runner-agreement.js';
import { ensurePublicId } from '../services/public-ids.js';
import { recordReferralFor, viaFromCode } from '../services/referrals.js';
import { MOTOR_MODES, canDrive, documentsNeeded } from './runner-account.js';

/** Checked, and turned into `+44…`, so the same number always finds the same account. */
const phoneSchema = z
  .string()
  .trim()
  .min(7)
  .max(20)
  .transform((value, context) => {
    const phone = ukPhone(value);
    if (!phone) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: NOT_A_UK_NUMBER });
      return z.NEVER;
    }
    return phone;
  });

const shopperSchema = z.object({
  displayName: z.string().trim().min(1).max(80),
  handle: z
    .string()
    .trim()
    .min(3)
    .max(30)
    .regex(/^[a-z0-9-]+$/, 'A handle can have small letters, numbers and dashes.')
    .optional(),
  phone: phoneSchema,
  spokenCode: z.string().trim().min(4).max(20).optional(),
  /** From /auth/verify-code: proof the number was confirmed with a code. */
  phoneProof: z.string().trim().max(500).optional(),
  preferredLanguage: z.string().trim().min(2).max(20).optional(),
  doorstepProtocol: z.string().trim().max(500).optional(),
  deliveryAddress: z.string().trim().max(300).optional(),
  substitutionDefault: z.enum(['no_substitutes', 'similar_item', 'ask_me']).optional(),
  budgetCapPence: z.number().int().positive().optional(),
  /** The share link they came by: a Shop Partner, an organisation, staff, a Shopper or a Runner. */
  joinedVia: z
    .string()
    .trim()
    .regex(/^(partner|organisation|staff|shopper|runner):[A-Za-z0-9_-]{1,40}$/)
    .optional(),
  /**
   * "Did someone introduce you? Their code (optional)" (Anthony, 30 October 2026): recorded as
   * their referral when no link was used.
   */
  introducedBy: z.string().trim().max(60).optional(),
  /**
   * The sign-up page told them, before this, that whoever invited them sees their first name and
   * earns from their orders (ruling 108). Nothing is earned from anybody who was not told.
   */
  referralNotice: z.literal(true).optional(),
});

const runnerSchema = z.object({
  name: z.string().trim().min(1).max(80),
  phone: phoneSchema,
  vehicleType: z.enum(['on_foot', 'bicycle', 'motorbike', 'car', 'van']).optional(),
  /** Every way they might deliver (ruling, 2 October 2026): tick all, so switching needs nothing new. */
  travelModes: z
    .array(z.enum(['on_foot', 'bicycle', 'motorbike', 'car', 'van']))
    .min(1, 'Please choose at least one way you will deliver.')
    .max(5)
    .optional(),
  /**
   * Whoever invited them, from the link they followed: a Runner's ID, or a Shopper's referral
   * link for a driver, "shopper-<handle>" (30 October 2026).
   */
  referredBy: z.string().trim().max(60).optional(),
  /**
   * Anybody's referral link they came by (Anthony, 30 October 2026): a Shopper, a shop or an
   * organisation can bring a Runner too, as kind:code.
   */
  joinedVia: z
    .string()
    .trim()
    .regex(/^(partner|organisation|staff|shopper|runner):[A-Za-z0-9_-]{1,40}$/)
    .optional(),
  stripeConnectedAccountId: z.string().trim().max(120).optional(),
  /** "Did someone introduce you? Their code (optional)" (Anthony, 30 October 2026). */
  introducedBy: z.string().trim().max(60).optional(),
  /** Agreeing to the Runner agreement as they sign up (ruling 55). Or later, before a job. */
  agreement: agreementSchema.optional(),
  /** The tick "I am 18 or over" (Anthony, 30 October 2026): required, and kept with its time. */
  adult: z.literal(true, {
    errorMap: () => ({ message: 'Please tick to say you are 18 or over.' }),
  }),
  /** Where they live, which gives their area: they are only offered jobs there (30 October 2026). */
  homePostcode: z
    .string()
    .trim()
    .max(10)
    .refine((value) => tidyPostcode(value) !== '', 'Please give your home postcode, like ME7 1AA.')
    .transform((value) => tidyPostcode(value)),
});

const profileSchema = z.object({
  displayName: z.string().trim().min(1).max(80).optional(),
  preferredLanguage: z.string().trim().min(2).max(20).optional(),
  doorstepProtocol: z.string().trim().max(500).optional(),
  deliveryAddress: z.string().trim().max(300).optional(),
  substitutionDefault: z.enum(['no_substitutes', 'similar_item', 'ask_me']).optional(),
  budgetCapPence: z.number().int().positive().nullable().optional(),
  /** Optional, for analysis only, and can be taken away again (null). */
  ageBand: z.enum(['under_25', '25_44', '45_64', '65_plus']).nullable().optional(),
});

export async function registerAccountRoutes(app: FastifyInstance): Promise<void> {
  const { repository, config, env, now } = app.ctx;

  app.post('/shoppers', async (request, reply) => {
    const input = shopperSchema.parse(request.body);

    // Once codes really go out, a new account's number is confirmed with one first (ruling
    // 33), so nobody can open an account on somebody else's phone.
    if (phoneConfirmedAtSignUp(app.ctx)) {
      const proof = input.phoneProof
        ? verifyPhoneProof(input.phoneProof, env.authTokenSecret, now())
        : null;
      if (!proof || proof.role !== 'shopper' || proof.phone !== ukPhone(input.phone)) {
        throw new BadRequestError(
          'Please confirm your phone number with the code we send it, then try again.',
        );
      }
    }

    if (await repository.shoppers.findByPhone(input.phone)) {
      throw new ConflictError('There is already an account on that phone number.');
    }

    let handle = input.handle ?? suggestHandle(input.displayName, 1);
    for (let attempt = 2; await repository.shoppers.findByHandle(handle); attempt += 1) {
      if (input.handle) {
        throw new ConflictError('Somebody already has that name. Please pick another.');
      }
      handle = suggestHandle(input.displayName, attempt);
    }

    const shopper = await repository.shoppers.create({
      displayName: input.displayName,
      handle,
      phone: input.phone,
      spokenCodeHash: input.spokenCode ? hashCode(input.spokenCode, env.authTokenSecret) : null,
      preferredLanguage: input.preferredLanguage ?? 'en-GB',
      doorstepProtocol: input.doorstepProtocol ?? '',
      deliveryAddress: input.deliveryAddress ?? '',
      substitutionDefault: input.substitutionDefault ?? 'ask_me',
      budgetCapPence: input.budgetCapPence ?? null,
      // Every new Shopper's first month of membership is free (ruling 58), with pay-as-you-go
      // delivery; membership's extras (Recipes, a free Finds It) are open for it.
      freeMonthUntil: freeMonthEnd(config, now()),
    });
    if (input.joinedVia) {
      await repository.shoppers.update(shopper.id, { joinedVia: input.joinedVia });
      // Whoever's link it was, of any kind, is recorded as referring them (30 October 2026).
      await recordReferralFor(
        app.ctx,
        input.joinedVia,
        'shopper',
        shopper.id,
        request.log,
        input.referralNotice,
      );
    } else if (input.introducedBy) {
      // No link used: the code they typed, if it is somebody's (30 October 2026). Never their own.
      const typed = await viaFromCode(app.ctx, input.introducedBy);
      if (typed) {
        await recordReferralFor(
          app.ctx,
          typed,
          'shopper',
          shopper.id,
          request.log,
          input.referralNotice,
        );
      }
    }
    // Every area is open (Anthony, 30 October 2026): signing up says nothing about Runners in
    // their area. Any warning comes only as they place an order.
    locateLater(app.ctx, shopper.deliveryAddress, request.log);

    const token = signSession(
      sessionClaimsNow(shopper.id, 'shopper', env, now()),
      env.authTokenSecret,
    );

    void reply.status(201);
    return {
      shopper: await publicShopper(app.ctx, shopper),
      token,
    };
  });

  /**
   * Who invited a new Runner, as kept on `Runner.referredBy`: a Runner's ID ("R4K7Q2AB"), or
   * "shopper:<handle>" for a Shopper who sent their referral link to a driver because their area
   * had no Runner yet (Anthony, 30 October 2026). Anything unknown is not kept.
   */
  async function runnerReferrer(given: string): Promise<string | null> {
    const shopper = /^shopper[:-]([A-Za-z0-9_-]{1,40})$/.exec(given);
    if (shopper) {
      const found = await repository.shoppers.findByHandle(shopper[1] ?? '');
      return found && !found.erasedAt ? `shopper:${found.handle}` : null;
    }
    if (given.length > 20) return null;
    return (await repository.runners.findByReferralCode(given.toUpperCase()))?.referralCode ?? null;
  }

  app.post('/runners', async (request, reply) => {
    const input = runnerSchema.parse(request.body);

    if (await repository.runners.findByPhone(input.phone)) {
      throw new ConflictError('There is already a Runner on that phone number.');
    }

    const travelModes = [...new Set(input.travelModes ?? [input.vehicleType ?? 'on_foot'])];
    // They start walking or cycling if they can; a car, motorbike or van waits for the licence and
    // insurance to be checked.
    const firstMode =
      input.vehicleType ??
      travelModes.find((mode) => !MOTOR_MODES.includes(mode)) ??
      (travelModes[0] as (typeof travelModes)[number]);
    const referrer = input.referredBy ? await runnerReferrer(input.referredBy) : null;

    const agreed = input.agreement ? agreementRecord(input.agreement, now()) : {};
    const runner = await repository.runners.create({
      ...agreed,
      name: input.name,
      phone: input.phone,
      vehicleType: firstMode,
      travelModes,
      referralCode: newReferralCode('R'),
      referredBy: referrer,
      stripeConnectedAccountId: input.stripeConnectedAccountId ?? null,
      // Both checks start false. No Runner is offered a job until a person has verified
      // their right to work and their criminal record check.
      rightToWorkVerified: false,
      criminalRecordCheckVerified: false,
      available: false,
      homePostcode: input.homePostcode,
      adultConfirmedAt: now(),
    });
    // Who referred them (30 October 2026): a Runner's own ID first, as before, or anybody's link,
    // or, when no link was used, the code they typed.
    await recordReferralFor(
      app.ctx,
      referrer
        ? referrer.startsWith('shopper:')
          ? referrer
          : `runner:${referrer}`
        : (input.joinedVia ?? (await viaFromCode(app.ctx, input.introducedBy))),
      'runner',
      runner.id,
      request.log,
    );
    // Its place is looked up in the background: a sign-up never waits for it.
    locateLater(app.ctx, input.homePostcode, request.log);

    const token = signSession(
      sessionClaimsNow(runner.id, 'runner', env, now()),
      env.authTokenSecret,
    );

    void reply.status(201);
    return {
      runner: publicRunner(runner),
      token,
      nextSteps: [
        ...documentsNeeded(travelModes).map((kind) =>
          kind === 'face_photo'
            ? 'A photo of your face, for Shoppers to know you at the door.'
            : kind === 'right_to_work'
              ? 'Your right to work in the UK: a share code, or a photo of your passport.'
              : kind === 'dbs'
                ? 'A basic DBS certificate, or its share code.'
                : kind === 'insurance'
                  ? 'Your motor insurance certificate, covering delivery work.'
                  : kind === 'driving_licence_front'
                    ? 'The front of your driving licence.'
                    : 'The back of your driving licence.',
        ),
        // Rule Two, from the constant. The figure a Runner is told is the figure the
        // payout route transfers, because both read the same number.
        `You will be paid ${formatPence(RUNNER_PAYMENT_PENCE, config.store.currencySymbol)} for every order you complete, or ${formatPence(config.fees.largeOrderRunnerPaymentPence, config.store.currencySymbol)} for an order of ${formatPence(config.fees.largeOrderFromPence, config.store.currencySymbol)} or more of shopping.`,
      ],
    };
  });

  app.get('/me', async (request) => {
    const session = requireSession(request);
    // Past half its life, the sign-in is renewed for the full lifetime (ruling 88): the Runner
    // page asks every five seconds, so a Runner on shift is never timed out.
    const renewed = renewedSession(session);
    if (session.role === 'runner') {
      const runner = await repository.runners.findById(session.accountId);
      if (!runner) throw new NotFoundError('account');
      return { role: 'runner', runner: publicRunner(runner), ...renewed };
    }
    const shopper = await repository.shoppers.findById(session.accountId);
    if (!shopper) throw new NotFoundError('account');
    // Their speakable Shopper ID (ruling 97), made the first time their account is read.
    await ensurePublicId(app.ctx, 'shopper', shopper);
    return { role: 'shopper', shopper: await publicShopper(app.ctx, shopper), ...renewed };
  });

  /** A fresh token with the same claims, when the current one is past half its life. */
  function renewedSession(
    session: Session,
  ): Partial<{ refreshedToken: string; expiresAt: string }> {
    const lifetimeMs = sessionTtlHours(env) * 3_600_000;
    if (!pastHalfLife(session, lifetimeMs, now())) return {};
    const claims = sessionClaimsNow(session.accountId, session.role, env, now());
    return {
      refreshedToken: signSession(claims, env.authTokenSecret),
      expiresAt: new Date(claims.expiresAt * 1000).toISOString(),
    };
  }

  app.patch('/me', async (request) => {
    const session = requireSession(request, 'shopper');
    const patch = profileSchema.parse(request.body);
    const current = await repository.shoppers.findById(session.accountId);
    if (!current) throw new NotFoundError('account');
    // Changing the registered home address needs the PIN (Section D): PUT /me/home-address.
    // Giving one for the first time, when there is none, is part of setting the account up.
    if (
      patch.deliveryAddress !== undefined &&
      current.deliveryAddress.trim() !== '' &&
      patch.deliveryAddress.trim() !== current.deliveryAddress.trim()
    ) {
      throw new ForbiddenError(
        'Changing your home address needs your PIN. You can change it in Your addresses.',
      );
    }
    const shopper = await repository.shoppers.update(session.accountId, patch);
    if (patch.deliveryAddress) locateLater(app.ctx, patch.deliveryAddress, request.log);
    return { shopper: await publicShopper(app.ctx, shopper) };
  });

  /** Runners say when they are on shift, and where they are. */
  /**
   * Agreeing to the Runner agreement, for a Runner who did not at sign-up, or when it has
   * changed (ruling 55). Kept with the date, the version and how they agreed.
   */
  app.post('/runners/me/agreement', async (request) => {
    const session = requireSession(request, 'runner');
    const input = agreementSchema.parse(request.body ?? {});
    const runner = await repository.runners.findById(session.accountId);
    if (!runner) throw new NotFoundError('account');
    const updated = await repository.runners.update(runner.id, agreementRecord(input, now()));
    return {
      runner: publicRunner(updated),
      message: 'Thank you. You have agreed to the Runner agreement, and you can take jobs.',
    };
  });

  app.post('/runners/me/availability', async (request) => {
    const session = requireSession(request, 'runner');
    const body = z
      .object({
        available: z.boolean(),
        latitude: z.number().min(-90).max(90).optional(),
        longitude: z.number().min(-180).max(180).optional(),
      })
      .parse(request.body);

    const current = await repository.runners.findById(session.accountId);
    if (!current) throw new NotFoundError('account');
    if (body.available && current.leftAt) {
      throw new ConflictError('Your Runner account is closed. Please talk to us to come back.');
    }
    if (body.available && MOTOR_MODES.includes(current.vehicleType) && !canDrive(current, now())) {
      throw new ConflictError(
        'Before you can deliver by car, motorbike or van, we need your driving licence and insurance checked and in date. Switch to walking or bicycle to start now.',
        { needs: 'licence_and_insurance' },
      );
    }
    const runner = await repository.runners.update(session.accountId, {
      available: body.available,
      ...(body.latitude !== undefined ? { latitude: body.latitude } : {}),
      ...(body.longitude !== undefined ? { longitude: body.longitude } : {}),
    });
    // Somebody may have been waiting for a Runner. Look now rather than at the next sweep.
    if (body.available && app.ctx.autoOffer) {
      await sweepOffers(app.ctx, (orderId, failure) => {
        request.log.warn({ orderId, err: failure }, 'Could not offer a waiting order');
      });
    }
    return { runner: publicRunner(runner) };
  });

  /**
   * Rule: deletion is a date, not a deletion. The account and its history stay for the
   * configured recycle bin window so it can be brought back.
   */
  app.post('/account/delete', async (request) => {
    const session = requireSession(request);
    if (session.role !== 'shopper') {
      throw new BadRequestError(
        `A Runner account is closed with Close my Runner account on your Runner page, or by asking ${config.assistantName}, so your pay and deposit are settled.`,
      );
    }

    const shopper = await repository.shoppers.findById(session.accountId);
    if (!shopper) throw new NotFoundError('account');

    const days = config.accountDeletion.recycleBinDays;
    const scheduledFor = new Date(now().getTime() + days * 24 * 3600 * 1000);
    await repository.shoppers.update(shopper.id, { deletionScheduledFor: scheduledFor });

    return {
      deletionScheduledFor: scheduledFor.toISOString(),
      recycleBinDays: days,
      message: `Your account will be deleted in ${days} days. Until then you can change your mind and we will put everything back.`,
    };
  });

  app.post('/account/restore', async (request) => {
    const session = requireSession(request, 'shopper');
    const shopper = await repository.shoppers.findById(session.accountId);
    if (!shopper) throw new NotFoundError('account');
    if (shopper.deletionScheduledFor === null) {
      return { restored: false, message: 'Your account was not going to be deleted.' };
    }
    await repository.shoppers.update(shopper.id, { deletionScheduledFor: null });
    return { restored: true, message: 'Your account is staying. Nothing was lost.' };
  });
}

/**
 * What a Shopper's own screens may know about their account, with the delivery price that
 * applies to them now (their plan, or an organisation that looks after them), so the basket
 * shows the same total the server will charge.
 */
async function publicShopper(
  ctx: Pick<AppContext, 'repository' | 'now'>,
  shopper: import('../domain.js').Shopper,
) {
  const {
    spokenCodeHash: _code,
    pinHash,
    pinFailedAttempts: _attempts,
    pinLockedUntil: _locked,
    stripeCustomerId: _customer,
    ...rest
  } = shopper;
  const at = ctx.now();
  return {
    ...rest,
    hasPin: pinHash !== null,
    deliveryPlan: await deliveryPlanFor(ctx, shopper, at),
    activePlan: activePlan(shopper, at),
    inFreeMonth: inFreeMonth(shopper, at),
    // Recipes and a free Finds It a month: on any plan, and during the free month.
    membershipExtras: hasMembershipExtras(shopper, at),
    // Plus and Family: no adverts.
    plusExtras: hasPlusExtras(shopper, at),
    // The monthly order allowance (ruling 73): which applies, and the Shopper's own orders so
    // far this calendar month, so the basket shows any extra delivery charge before the yes.
    allowancePlan: await allowancePlanFor(ctx, shopper, at),
    ordersThisMonth: (await orderNumberThisMonth(ctx, shopper, at)) - 1,
  };
}

function publicRunner(runner: import('../domain.js').Runner) {
  // Whether they have agreed to the Runner agreement as it stands today (ruling 55).
  return { ...runner, agreementCurrent: hasAgreed(runner) };
}
