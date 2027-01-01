/**
 * The PostgreSQL implementation of the repository, over Prisma.
 *
 * Every method here is a thin mapping. The rules live in the services and the routes, not
 * in the database layer, so that they are proved by tests that run without a database.
 */

import { PrismaClient } from '@prisma/client';

import { newReferralCode } from '../lib/referral.js';

import type { OrderStatus } from '@aldilivery/core';

import type {
  AccountRole,
  AreaRecord,
  AreaWaiting,
  CatalogueItem,
  JobAllocation,
  JobOffer,
  JobOfferOutcome,
  Order,
  OrderItem,
  PostcodePlace,
  RecurringSet,
  Runner,
  Shopper,
} from '../domain.js';
import { erasedOrderPatch, erasedRunnerPatch, erasedShopperPatch } from './erasure.js';
import type { CatalogueSearchOptions, Repository } from './repository.js';
import { REVIEW_OUTCOMES, SCHEDULED_WAITING } from './repository.js';

export function createPrismaClient(databaseUrl?: string): PrismaClient {
  return new PrismaClient(databaseUrl ? { datasources: { db: { url: databaseUrl } } } : undefined);
}

function toOrder(row: any): Order {
  return {
    ...row,
    items: (row.items ?? []).map((item: any) => ({ ...item })) as OrderItem[],
  } as Order;
}

function toSet(row: any): RecurringSet {
  return { ...row, items: (row.items ?? []).map((item: any) => ({ ...item })) } as RecurringSet;
}

export function prismaRepository(prisma: PrismaClient): Repository {
  return {
    shoppers: {
      async create(input) {
        return (await prisma.shopper.create({ data: { ...input } })) as unknown as Shopper;
      },
      async findById(id) {
        return (await prisma.shopper.findUnique({ where: { id } })) as unknown as Shopper | null;
      },
      async findByPhone(phone) {
        return (await prisma.shopper.findUnique({ where: { phone } })) as unknown as Shopper | null;
      },
      async findByHandle(handle) {
        return (await prisma.shopper.findUnique({
          where: { handle },
        })) as unknown as Shopper | null;
      },
      async findByFamilyCode(code) {
        return (await prisma.shopper.findUnique({
          where: { familyCode: code },
        })) as unknown as Shopper | null;
      },
      async count() {
        return prisma.shopper.count();
      },
      async listReferred() {
        return (await prisma.shopper.findMany({
          where: {
            OR: [
              { joinedVia: { startsWith: 'shopper:' } },
              { joinedVia: { startsWith: 'runner:' } },
            ],
          },
          orderBy: { createdAt: 'asc' },
        })) as unknown as Shopper[];
      },
      async countJoinedVia(via) {
        return prisma.shopper.count({ where: { joinedVia: via } });
      },
      async listPinLocked(at) {
        return (await prisma.shopper.findMany({
          where: { erasedAt: null, pinLockedUntil: { gt: at } },
        })) as unknown as Shopper[];
      },
      async listDueForErasure(at) {
        return (await prisma.shopper.findMany({
          where: { erasedAt: null, deletionScheduledFor: { lte: at } },
        })) as unknown as Shopper[];
      },
      async listPlansDue(at) {
        return (await prisma.shopper.findMany({
          where: {
            erasedAt: null,
            plan: { not: null },
            planRenews: true,
            familyOwnerId: null,
            planUntil: { lte: at },
          },
        })) as unknown as Shopper[];
      },
      async listFreeMonthEnding(from, to) {
        return (await prisma.shopper.findMany({
          where: {
            erasedAt: null,
            freeMonthReminderSentAt: null,
            freeMonthUntil: { gt: from, lte: to },
          },
        })) as unknown as Shopper[];
      },
      async listOnPlan(at) {
        return (await prisma.shopper.findMany({
          where: { erasedAt: null, plan: { not: null }, planUntil: { gt: at } },
        })) as unknown as Shopper[];
      },
      async listFamily(ownerId) {
        return (await prisma.shopper.findMany({
          where: { familyOwnerId: ownerId },
          orderBy: { createdAt: 'asc' },
        })) as unknown as Shopper[];
      },
      async update(id, patch) {
        return (await prisma.shopper.update({
          where: { id },
          data: patch as any,
        })) as unknown as Shopper;
      },
    },

    runners: {
      async create(input) {
        return (await prisma.runner.create({
          data: {
            ...input,
            referralCode: input.referralCode ?? newReferralCode('R'),
            travelModes: input.travelModes ?? [input.vehicleType ?? 'on_foot'],
          } as any,
        })) as unknown as Runner;
      },
      async findById(id) {
        return (await prisma.runner.findUnique({ where: { id } })) as unknown as Runner | null;
      },
      async findByPhone(phone) {
        return (await prisma.runner.findUnique({ where: { phone } })) as unknown as Runner | null;
      },
      async findByReferralCode(referralCode) {
        return (await prisma.runner.findUnique({
          where: { referralCode },
        })) as unknown as Runner | null;
      },
      async update(id, patch) {
        return (await prisma.runner.update({
          where: { id },
          data: patch as any,
        })) as unknown as Runner;
      },
      async listAvailable() {
        return (await prisma.runner.findMany({
          where: { available: true },
          orderBy: [{ lastJobCompletedAt: 'asc' }, { createdAt: 'asc' }],
        })) as unknown as Runner[];
      },
      async delete(id) {
        // Checks, offers and payouts go with the Runner, by cascade in the schema.
        await prisma.runner.delete({ where: { id } });
      },
      async listAll() {
        return (await prisma.runner.findMany({
          orderBy: { createdAt: 'asc' },
        })) as unknown as Runner[];
      },
      async findByIssuingCardId(issuingCardId) {
        return (await prisma.runner.findUnique({
          where: { issuingCardId },
        })) as unknown as Runner | null;
      },
      async listWithCards() {
        return (await prisma.runner.findMany({
          where: { issuingCardId: { not: null } },
          orderBy: { createdAt: 'asc' },
        })) as unknown as Runner[];
      },
    },

    cardAuthorizations: {
      async upsert(input) {
        const { stripeId, ...rest } = input;
        return (await prisma.cardAuthorization.upsert({
          where: { stripeId },
          create: input,
          update: rest,
        })) as any;
      },
      async findByStripeId(stripeId) {
        return (await prisma.cardAuthorization.findUnique({ where: { stripeId } })) as any;
      },
      async listForOrder(orderId) {
        return (await prisma.cardAuthorization.findMany({
          where: { orderId },
          orderBy: { at: 'asc' },
        })) as any;
      },
      async listRecent(where) {
        return (await prisma.cardAuthorization.findMany({
          where: where.declinedOnly ? { approved: false } : {},
          orderBy: { at: 'desc' },
          take: where.limit,
        })) as any;
      },
    },

    runnerDocuments: {
      async create(input) {
        return (await prisma.runnerDocument.create({ data: input as any })) as any;
      },
      async findById(id) {
        return (await prisma.runnerDocument.findUnique({ where: { id } })) as any;
      },
      async listForRunner(runnerId) {
        return (await prisma.runnerDocument.findMany({
          where: { runnerId },
          orderBy: { createdAt: 'desc' },
        })) as any;
      },
      async listSubmitted() {
        return (await prisma.runnerDocument.findMany({
          where: { status: 'submitted' },
          orderBy: { createdAt: 'asc' },
        })) as any;
      },
      async update(id, patch) {
        return (await prisma.runnerDocument.update({ where: { id }, data: patch as any })) as any;
      },
    },

    deviceSightings: {
      async record(deviceId, accountKind, accountId, at) {
        await prisma.deviceSighting.upsert({
          where: { deviceId_accountKind_accountId: { deviceId, accountKind, accountId } },
          create: { deviceId, accountKind, accountId, firstSeenAt: at, lastSeenAt: at },
          update: { lastSeenAt: at },
        });
      },
      async listForAccount(accountKind, accountId) {
        const rows = await prisma.deviceSighting.findMany({
          where: { accountKind, accountId },
          select: { deviceId: true },
        });
        return rows.map((row) => row.deviceId);
      },
    },

    ambassadorClaims: {
      async create(input) {
        return (await prisma.ambassadorClaim.create({ data: input })) as any;
      },
      async findById(id) {
        return (await prisma.ambassadorClaim.findUnique({ where: { id } })) as any;
      },
      async listForShop(partnerShopId) {
        return (await prisma.ambassadorClaim.findMany({
          where: { partnerShopId },
          orderBy: { createdAt: 'asc' },
        })) as any;
      },
      async update(id, patch) {
        return (await prisma.ambassadorClaim.update({ where: { id }, data: patch })) as any;
      },
    },

    ambassadorPrizes: {
      async decide(input) {
        // One decision a month, however often the sweep runs.
        const made = await prisma.ambassadorPrize.createMany({
          data: [input],
          skipDuplicates: true,
        });
        if (made.count === 0) return null;
        return (await prisma.ambassadorPrize.findUnique({ where: { month: input.month } })) as any;
      },
      async findByMonth(month) {
        return (await prisma.ambassadorPrize.findUnique({ where: { month } })) as any;
      },
      async list() {
        return (await prisma.ambassadorPrize.findMany({ orderBy: { month: 'desc' } })) as any;
      },
    },

    reminders: {
      async create(input) {
        return (await prisma.reminder.create({ data: input })) as any;
      },
      async findById(id) {
        return (await prisma.reminder.findUnique({ where: { id } })) as any;
      },
      async listFor(accountKind, accountId) {
        return (await prisma.reminder.findMany({
          where: { accountKind, accountId },
          orderBy: { dueAt: 'asc' },
        })) as any;
      },
      async listDue(at) {
        return (await prisma.reminder.findMany({
          where: { status: 'scheduled', dueAt: { lte: at } },
          orderBy: { dueAt: 'asc' },
        })) as any;
      },
      async update(id, patch) {
        return (await prisma.reminder.update({ where: { id }, data: patch })) as any;
      },
    },

    ambassadorDocuments: {
      async create(input) {
        const { image, ...rest } = input;
        return (await prisma.ambassadorDocument.create({
          data: { ...rest, image: image ? Buffer.from(image) : null },
        })) as any;
      },
      async findById(id) {
        return (await prisma.ambassadorDocument.findUnique({ where: { id } })) as any;
      },
      async listForAgreement(agreementId) {
        return (await prisma.ambassadorDocument.findMany({
          where: { agreementId },
          orderBy: { createdAt: 'desc' },
        })) as any;
      },
      async listSubmitted() {
        return (await prisma.ambassadorDocument.findMany({
          where: { status: 'submitted' },
          orderBy: { createdAt: 'asc' },
        })) as any;
      },
      async update(id, patch) {
        const { image, ...rest } = patch;
        return (await prisma.ambassadorDocument.update({
          where: { id },
          data: {
            ...rest,
            ...(image === undefined ? {} : { image: image ? Buffer.from(image) : null }),
          },
        })) as any;
      },
      async eraseFor(accountKind, accountId, at) {
        const kept = {
          accountKind,
          accountId,
          OR: [{ image: { not: null } }, { shareCode: { not: null } }],
        };
        await prisma.ambassadorDocument.updateMany({
          where: { ...kept, erasedAt: null },
          data: { erasedAt: at },
        });
        const erased = await prisma.ambassadorDocument.updateMany({
          where: kept,
          data: { image: null, contentType: null, shareCode: null },
        });
        return erased.count;
      },
    },

    ambassadorNotes: {
      async create(input) {
        return (await prisma.ambassadorNote.create({ data: input })) as any;
      },
      async list() {
        return (await prisma.ambassadorNote.findMany({ orderBy: { at: 'asc' } })) as any;
      },
      async deleteDue(at) {
        const removed = await prisma.ambassadorNote.deleteMany({
          where: { deleteAfter: { not: null, lte: at } },
        });
        return removed.count;
      },
    },

    sos: {
      async create(input) {
        return (await prisma.runnerSos.create({ data: input })) as any;
      },
      async findById(id) {
        return (await prisma.runnerSos.findUnique({ where: { id } })) as any;
      },
      async findByLinkCodeHash(linkCodeHash) {
        return (await prisma.runnerSos.findUnique({ where: { linkCodeHash } })) as any;
      },
      async findActiveForRunner(runnerId) {
        return (await prisma.runnerSos.findFirst({
          where: { runnerId, endedAt: null },
          orderBy: { startedAt: 'desc' },
        })) as any;
      },
      async listSince(since) {
        return (await prisma.runnerSos.findMany({
          where: { OR: [{ endedAt: null }, { startedAt: { gte: since } }] },
          orderBy: { startedAt: 'desc' },
        })) as any;
      },
      async update(id, patch) {
        return (await prisma.runnerSos.update({ where: { id }, data: patch })) as any;
      },
    },

    referralRewards: {
      async create(input) {
        return (await prisma.referralReward.create({ data: input })) as any;
      },
      async list() {
        return (await prisma.referralReward.findMany({ orderBy: { createdAt: 'asc' } })) as any;
      },
    },

    vouchers: {
      async create(input) {
        const made = await prisma.referralVoucher.createMany({
          data: [input],
          skipDuplicates: true,
        });
        if (made.count === 0) return null;
        return (await prisma.referralVoucher.findUnique({
          where: { levelId: input.levelId },
        })) as any;
      },
      async findById(id) {
        return (await prisma.referralVoucher.findUnique({ where: { id } })) as any;
      },
      async findByLevel(levelId) {
        return (await prisma.referralVoucher.findUnique({ where: { levelId } })) as any;
      },
      async listFor(accountKind, accountId) {
        return (await prisma.referralVoucher.findMany({
          where: { accountKind, accountId },
          orderBy: { sentAt: 'desc' },
        })) as any;
      },
      async listDue(at) {
        return (await prisma.referralVoucher.findMany({
          where: { nextReminderAt: { lte: at } },
          orderBy: { nextReminderAt: 'asc' },
        })) as any;
      },
      async update(id, patch) {
        return (await prisma.referralVoucher.update({ where: { id }, data: patch as any })) as any;
      },
      async eraseFor(accountKind, accountId, at) {
        const result = await prisma.referralVoucher.updateMany({
          where: { accountKind, accountId },
          data: { code: '', link: null, nextReminderAt: null, ringingUntil: null, erasedAt: at },
        });
        return result.count;
      },
    },

    referrals: {
      async record(input) {
        // Two sign-ups at once can only ever keep one referrer for an account: the first.
        const made = await prisma.referral.createMany({ data: [input], skipDuplicates: true });
        if (made.count === 0) return null;
        return (await prisma.referral.findUnique({
          where: {
            joinedKind_joinedId: { joinedKind: input.joinedKind, joinedId: input.joinedId },
          },
        })) as any;
      },
      async findFor(joinedKind, joinedId) {
        return (await prisma.referral.findUnique({
          where: { joinedKind_joinedId: { joinedKind, joinedId } },
        })) as any;
      },
      async listForReferrer(referrerKind, referrerId) {
        return (await prisma.referral.findMany({
          where: { referrerKind, referrerId },
          orderBy: { createdAt: 'asc' },
        })) as any;
      },
      async list() {
        return (await prisma.referral.findMany({ orderBy: { createdAt: 'asc' } })) as any;
      },
      async reachLevel(input) {
        const made = await prisma.referralLevelReached.createMany({
          data: [input],
          skipDuplicates: true,
        });
        if (made.count === 0) return null;
        return (await prisma.referralLevelReached.findUnique({
          where: {
            referrerKind_referrerId_activeReferrals: {
              referrerKind: input.referrerKind,
              referrerId: input.referrerId,
              activeReferrals: input.activeReferrals,
            },
          },
        })) as any;
      },
      async findLevel(id) {
        return (await prisma.referralLevelReached.findUnique({ where: { id } })) as any;
      },
      async listLevels() {
        return (await prisma.referralLevelReached.findMany({
          orderBy: { reachedAt: 'asc' },
        })) as any;
      },
      async listLevelsFor(referrerKind, referrerId) {
        return (await prisma.referralLevelReached.findMany({
          where: { referrerKind, referrerId },
          orderBy: { reachedAt: 'asc' },
        })) as any;
      },
      async updateLevel(id, patch) {
        return (await prisma.referralLevelReached.update({ where: { id }, data: patch })) as any;
      },
    },

    referralEarnings: {
      async add(input) {
        const made = await prisma.referralEarning.createMany({
          data: [input],
          skipDuplicates: true,
        });
        if (made.count === 0) return null;
        return (await prisma.referralEarning.findUnique({
          where: { reference: input.reference },
        })) as any;
      },
      async update(id, patch) {
        return (await prisma.referralEarning.update({ where: { id }, data: patch })) as any;
      },
      async listFor(referrerKind, referrerId) {
        return (await prisma.referralEarning.findMany({
          where: { referrerKind, referrerId },
          orderBy: { at: 'asc' },
        })) as any;
      },
      async listForOrder(orderId) {
        return (await prisma.referralEarning.findMany({ where: { orderId } })) as any;
      },
      async list() {
        return (await prisma.referralEarning.findMany({ orderBy: { at: 'asc' } })) as any;
      },
      async createPayment(input) {
        const made = await prisma.referralPayment.createMany({
          data: [input],
          skipDuplicates: true,
        });
        if (made.count === 0) return null;
        return (await prisma.referralPayment.findUnique({
          where: {
            referrerKind_referrerId_month: {
              referrerKind: input.referrerKind,
              referrerId: input.referrerId,
              month: input.month,
            },
          },
        })) as any;
      },
      async findPayment(id) {
        return (await prisma.referralPayment.findUnique({ where: { id } })) as any;
      },
      async movePayment(id, from, patch) {
        const moved = await prisma.referralPayment.updateMany({
          where: { id, status: from },
          data: patch,
        });
        if (moved.count === 0) return null;
        return (await prisma.referralPayment.findUnique({ where: { id } })) as any;
      },
      async listPaymentsFor(referrerKind, referrerId) {
        return (await prisma.referralPayment.findMany({
          where: { referrerKind, referrerId },
          orderBy: { createdAt: 'desc' },
        })) as any;
      },
      async listPayments() {
        return (await prisma.referralPayment.findMany({ orderBy: { createdAt: 'desc' } })) as any;
      },
      async savePayDetails(input) {
        const { accountKind, accountId, ...rest } = input;
        return (await prisma.referralPayDetails.upsert({
          where: { accountKind_accountId: { accountKind, accountId } },
          create: input,
          update: rest,
        })) as any;
      },
      async findPayDetails(accountKind, accountId) {
        return (await prisma.referralPayDetails.findUnique({
          where: { accountKind_accountId: { accountKind, accountId } },
        })) as any;
      },
      async listPayDetails() {
        return (await prisma.referralPayDetails.findMany()) as any;
      },
      async deletePayDetails(accountKind, accountId) {
        const gone = await prisma.referralPayDetails.deleteMany({
          where: { accountKind, accountId },
        });
        return gone.count > 0;
      },
    },

    ambassadors: {
      async agree(input) {
        return (await prisma.ambassadorAgreement.upsert({
          where: {
            accountKind_accountId: { accountKind: input.accountKind, accountId: input.accountId },
          },
          create: input,
          update: {},
        })) as any;
      },
      async findAgreement(accountKind, accountId) {
        return (await prisma.ambassadorAgreement.findUnique({
          where: { accountKind_accountId: { accountKind, accountId } },
        })) as any;
      },
      async findAgreementById(id) {
        return (await prisma.ambassadorAgreement.findUnique({ where: { id } })) as any;
      },
      async findAgreementByCheckCode(checkCode) {
        return (await prisma.ambassadorAgreement.findUnique({ where: { checkCode } })) as any;
      },
      async listAgreements() {
        return (await prisma.ambassadorAgreement.findMany({ orderBy: { agreedAt: 'asc' } })) as any;
      },
      async updateAgreement(id, patch) {
        return (await prisma.ambassadorAgreement.update({ where: { id }, data: patch })) as any;
      },
      async findByReference(reference) {
        return (await prisma.ambassadorEntry.findUnique({ where: { reference } })) as any;
      },
      async updateEntry(id, patch) {
        return (await prisma.ambassadorEntry.update({ where: { id }, data: patch })) as any;
      },
      async listForOrder(orderId) {
        return (await prisma.ambassadorEntry.findMany({
          where: { orderId },
          orderBy: { at: 'asc' },
        })) as any;
      },
      async createWithdrawal(input) {
        return (await prisma.ambassadorWithdrawal.create({ data: input })) as any;
      },
      async findWithdrawal(id) {
        return (await prisma.ambassadorWithdrawal.findUnique({ where: { id } })) as any;
      },
      async updateWithdrawal(id, patch) {
        return (await prisma.ambassadorWithdrawal.update({ where: { id }, data: patch })) as any;
      },
      async listWithdrawalsFor(ambassadorKind, ambassadorId) {
        return (await prisma.ambassadorWithdrawal.findMany({
          where: { ambassadorKind, ambassadorId },
          orderBy: { requestedAt: 'desc' },
        })) as any;
      },
      async add(input) {
        // Each share, bonus and payment once only, however often it is worked out.
        const made = await prisma.ambassadorEntry.createMany({
          data: [input],
          skipDuplicates: true,
        });
        if (made.count === 0) return null;
        return (await prisma.ambassadorEntry.findUnique({
          where: { reference: input.reference },
        })) as any;
      },
      async listFor(ambassadorKind, ambassadorId) {
        return (await prisma.ambassadorEntry.findMany({
          where: { ambassadorKind, ambassadorId },
          orderBy: { at: 'asc' },
        })) as any;
      },
      async list() {
        return (await prisma.ambassadorEntry.findMany({ orderBy: { at: 'asc' } })) as any;
      },
    },

    runnerFeedback: {
      async create(input) {
        return (await prisma.runnerFeedback.create({ data: input })) as any;
      },
      async list() {
        return (await prisma.runnerFeedback.findMany({ orderBy: { createdAt: 'desc' } })) as any;
      },
    },

    problems: {
      async create(input) {
        return (await prisma.problemReport.create({ data: input })) as any;
      },
      async findById(id) {
        return (await prisma.problemReport.findUnique({ where: { id } })) as any;
      },
      async listForOrder(orderId) {
        return (await prisma.problemReport.findMany({
          where: { orderId },
          orderBy: { createdAt: 'desc' },
        })) as any;
      },
      async listOpen() {
        return (await prisma.problemReport.findMany({
          where: { status: 'open' },
          orderBy: { decideBy: 'asc' },
        })) as any;
      },
      async update(id, patch) {
        return (await prisma.problemReport.update({ where: { id }, data: patch as any })) as any;
      },
    },

    problemEvidence: {
      async create(input) {
        return (await prisma.problemEvidence.create({ data: input as any })) as any;
      },
      async findById(id) {
        return (await prisma.problemEvidence.findUnique({ where: { id } })) as any;
      },
      async listForReport(reportId) {
        return (await prisma.problemEvidence.findMany({
          where: { reportId },
          orderBy: { createdAt: 'asc' },
        })) as any;
      },
    },

    recoveries: {
      async create(input) {
        return (await prisma.runnerRecovery.create({ data: input })) as any;
      },
      async listOutstanding(runnerId) {
        const rows = await prisma.runnerRecovery.findMany({
          where: { runnerId, writtenOff: false },
          orderBy: { createdAt: 'asc' },
        });
        return rows.filter((row) => row.recoveredPence < row.amountPence) as any;
      },
      async listAllOutstanding() {
        const rows = await prisma.runnerRecovery.findMany({
          where: { writtenOff: false },
          orderBy: { createdAt: 'asc' },
        });
        return rows.filter((row) => row.recoveredPence < row.amountPence) as any;
      },
      async update(id, patch) {
        return (await prisma.runnerRecovery.update({ where: { id }, data: patch })) as any;
      },
    },

    calls: {
      async create(input) {
        return (await prisma.call.create({ data: input })) as any;
      },
      async findById(id) {
        return (await prisma.call.findUnique({ where: { id } })) as any;
      },
      async findByRoomName(roomName) {
        return (await prisma.call.findUnique({ where: { roomName } })) as any;
      },
      async findOpenForOrder(orderId) {
        return (await prisma.call.findFirst({
          where: { orderId, status: { not: 'ended' } },
          orderBy: { createdAt: 'desc' },
        })) as any;
      },
      async listChargesDue(shopperId) {
        return (await prisma.call.findMany({
          where: { shopperId, status: 'ended', chargeStatus: { in: ['pending', 'outstanding'] } },
          orderBy: { createdAt: 'asc' },
        })) as any;
      },
      async update(id, patch) {
        return (await prisma.call.update({ where: { id }, data: patch })) as any;
      },
    },

    partnerMessages: {
      async create(input) {
        return (await prisma.partnerOrderMessage.create({ data: input })) as any;
      },
      async listForOrder(orderId) {
        return (await prisma.partnerOrderMessage.findMany({
          where: { orderId },
          orderBy: { at: 'asc' },
        })) as any;
      },
    },

    publicIds: {
      async inUse(code) {
        const [shoppers, shops, organisations, staff, runners] = await Promise.all([
          prisma.shopper.count({ where: { publicId: code } }),
          prisma.partnerShop.count({ where: { publicId: code } }),
          prisma.organisation.count({ where: { publicId: code } }),
          prisma.staffMember.count({ where: { publicId: code } }),
          prisma.runner.count({ where: { referralCode: code } }),
        ]);
        return shoppers + shops + organisations + staff + runners > 0;
      },
    },

    callLegs: {
      async create(input) {
        return (await prisma.callLeg.create({ data: input })) as any;
      },
      async findById(id) {
        return (await prisma.callLeg.findUnique({ where: { id } })) as any;
      },
      async listForCall(callId) {
        return (await prisma.callLeg.findMany({
          where: { callId },
          orderBy: { createdAt: 'asc' },
        })) as any;
      },
      async findByInviteCodeHash(inviteCodeHash) {
        return (await prisma.callLeg.findUnique({ where: { inviteCodeHash } })) as any;
      },
      async update(id, patch) {
        return (await prisma.callLeg.update({ where: { id }, data: patch })) as any;
      },
    },

    savedAddresses: {
      async create(input) {
        return (await prisma.savedAddress.create({ data: input })) as any;
      },
      async listForShopper(shopperId) {
        return (await prisma.savedAddress.findMany({
          where: { shopperId },
          orderBy: { createdAt: 'asc' },
        })) as any;
      },
      async findById(id) {
        return (await prisma.savedAddress.findUnique({ where: { id } })) as any;
      },
      async delete(id) {
        await prisma.savedAddress.deleteMany({ where: { id } });
      },
    },

    pushSubscriptions: {
      async save(input) {
        // The device moves to whoever saved it last, of its kind; the other kind's claim stays.
        const owner = input.staffId
          ? { staffId: input.staffId }
          : input.runnerId
            ? { runnerId: input.runnerId }
            : { shopperId: input.shopperId };
        return (await prisma.pushSubscription.upsert({
          where: { endpoint: input.endpoint },
          create: {
            endpoint: input.endpoint,
            p256dh: input.p256dh,
            auth: input.auth,
            createdAt: input.createdAt,
            ...owner,
          },
          update: { ...owner, p256dh: input.p256dh, auth: input.auth },
        })) as any;
      },
      async listForShopper(shopperId) {
        return (await prisma.pushSubscription.findMany({ where: { shopperId } })) as any;
      },
      async listForStaff(staffId) {
        return (await prisma.pushSubscription.findMany({ where: { staffId } })) as any;
      },
      async listForRunner(runnerId) {
        return (await prisma.pushSubscription.findMany({ where: { runnerId } })) as any;
      },
      async deleteByEndpoint(endpoint) {
        await prisma.pushSubscription.deleteMany({ where: { endpoint } });
      },
    },

    itemQuestions: {
      async create(input) {
        return (await prisma.itemQuestion.create({ data: input })) as any;
      },
      async findById(id) {
        return (await prisma.itemQuestion.findUnique({ where: { id } })) as any;
      },
      async listForOrder(orderId) {
        return (await prisma.itemQuestion.findMany({
          where: { orderId },
          orderBy: { askedAt: 'asc' },
        })) as any;
      },
      async listRinging() {
        return (await prisma.itemQuestion.findMany({
          where: { callState: 'calling' },
          orderBy: { askedAt: 'asc' },
        })) as any;
      },
      async update(id, patch) {
        return (await prisma.itemQuestion.update({ where: { id }, data: patch as any })) as any;
      },
    },

    runnerChecks: {
      async create(input) {
        return (await prisma.runnerCheck.create({ data: input as any })) as any;
      },
      async listForRunner(runnerId) {
        return (await prisma.runnerCheck.findMany({
          where: { runnerId },
          orderBy: { checkedAt: 'asc' },
        })) as any;
      },
    },

    organisations: {
      async create(input) {
        return (await prisma.organisation.create({ data: { ...input } })) as any;
      },
      async findById(id) {
        return (await prisma.organisation.findUnique({ where: { id } })) as any;
      },
      async listServiceUsers(organisationId) {
        return (await prisma.shopper.findMany({
          where: { organisationId },
        })) as unknown as Shopper[];
      },
      async findByJoinCode(code) {
        return (await prisma.organisation.findUnique({ where: { joinCode: code } })) as any;
      },
      async list() {
        return (await prisma.organisation.findMany({ orderBy: { createdAt: 'asc' } })) as any;
      },
      async update(id, patch) {
        return (await prisma.organisation.update({ where: { id }, data: patch })) as any;
      },
    },

    circles: {
      async create(name) {
        return (await prisma.householdCircle.create({ data: { name } })) as any;
      },
      async addMember(circleId, shopperId, consent) {
        return (await prisma.householdCircleMember.create({
          data: { circleId, shopperId, ...consent },
        })) as any;
      },
      async listMembers(circleId) {
        return (await prisma.householdCircleMember.findMany({ where: { circleId } })) as any;
      },
    },

    catalogue: {
      async create(input) {
        return (await prisma.catalogueItem.create({
          data: { ...input } as any,
        })) as unknown as CatalogueItem;
      },
      async findById(id) {
        return (await prisma.catalogueItem.findUnique({
          where: { id },
        })) as unknown as CatalogueItem | null;
      },
      async findManyByIds(ids) {
        return (await prisma.catalogueItem.findMany({
          where: { id: { in: ids } },
        })) as unknown as CatalogueItem[];
      },
      async search(query, options: CatalogueSearchOptions = {}) {
        return (await prisma.catalogueItem.findMany({
          where: {
            ...(options.includeAgeRestricted ? {} : { ageRestricted: false }),
            retired: false,
            ...(options.category ? { category: options.category } : {}),
            ...(query.trim()
              ? {
                  OR: [
                    { name: { contains: query.trim(), mode: 'insensitive' as const } },
                    { category: { contains: query.trim(), mode: 'insensitive' as const } },
                  ],
                }
              : {}),
          },
          orderBy: { name: 'asc' },
          take: options.limit ?? 50,
        })) as unknown as CatalogueItem[];
      },
      async update(id, patch) {
        return (await prisma.catalogueItem.update({ where: { id }, data: patch })) as any;
      },
    },

    paymentMethods: {
      async create(input) {
        return (await prisma.paymentMethod.create({ data: { ...input } as any })) as any;
      },
      async findById(id) {
        return (await prisma.paymentMethod.findUnique({ where: { id } })) as any;
      },
      async listForShopper(shopperId) {
        return (await prisma.paymentMethod.findMany({ where: { shopperId } })) as any;
      },
    },

    orders: {
      async create(input) {
        const { items, ...rest } = input;
        const row = await prisma.order.create({
          data: {
            ...(rest as any),
            items: { create: items.map((item) => ({ ...item })) },
          },
          include: { items: true },
        });
        return toOrder(row);
      },
      async findById(id) {
        const row = await prisma.order.findUnique({ where: { id }, include: { items: true } });
        return row ? toOrder(row) : null;
      },
      async update(id, patch) {
        const row = await prisma.order.update({
          where: { id },
          data: patch as any,
          include: { items: true },
        });
        return toOrder(row);
      },
      async addItem(orderId, item) {
        return (await prisma.orderItem.create({
          data: { ...item, orderId } as any,
        })) as unknown as OrderItem;
      },
      async updateItem(itemId, patch) {
        return (await prisma.orderItem.update({
          where: { id: itemId },
          data: patch as any,
        })) as unknown as OrderItem;
      },
      async listForShopper(shopperId) {
        const rows = await prisma.order.findMany({
          where: { shopperId, splitParentId: null },
          include: { items: true },
          orderBy: { createdAt: 'desc' },
        });
        return rows.map(toOrder);
      },
      async listParts(parentId) {
        const rows = await prisma.order.findMany({
          // A part replaced when the rest was planned again (ruling 61) is cancelled, not a part.
          where: { splitParentId: parentId, status: { not: 'cancelled' } },
          include: { items: true },
          orderBy: { splitPart: 'asc' },
        });
        return rows.map(toOrder);
      },
      async listByStatus(status: OrderStatus) {
        const rows = await prisma.order.findMany({
          where: { status: status as any },
          include: { items: true },
        });
        return rows.map(toOrder);
      },
      async listByPool(poolId) {
        const rows = await prisma.order.findMany({ where: { poolId }, include: { items: true } });
        return rows.map(toOrder);
      },
      async listByReimbursementStatus(status) {
        const rows = await prisma.order.findMany({
          where: { reimbursementStatus: status },
          include: { items: true },
          orderBy: { updatedAt: 'desc' },
        });
        return rows.map(toOrder);
      },
      async countForRunner(runnerId) {
        return prisma.order.count({ where: { runnerId } });
      },
      async listForRunner(runnerId) {
        const rows = await prisma.order.findMany({
          where: { runnerId },
          include: { items: true },
          orderBy: { createdAt: 'desc' },
        });
        return rows.map(toOrder);
      },
      async listByTillStatus(status) {
        const rows = await prisma.order.findMany({
          where: { tillStatus: status },
          include: { items: true },
          orderBy: { updatedAt: 'desc' },
        });
        return rows.map(toOrder);
      },
      async findBySetOccurrence(setId, fireAt) {
        const row = await prisma.order.findFirst({
          where: { setId, setFireAt: fireAt },
          include: { items: true },
        });
        return row ? toOrder(row) : null;
      },
      async listForPartnerShop(where) {
        const rows = await prisma.order.findMany({
          where: {
            createdAt: { gte: where.since },
            OR: [
              { restaurantShopId: where.shopId },
              ...(where.catalogueItemIds.length > 0
                ? [{ items: { some: { catalogueItemId: { in: [...where.catalogueItemIds] } } } }]
                : []),
            ],
          },
          include: { items: true },
          orderBy: { createdAt: 'desc' },
        });
        return rows.map(toOrder);
      },
      async listScheduled() {
        const rows = await prisma.order.findMany({
          where: { deliveryDay: { not: null }, status: { in: [...SCHEDULED_WAITING] as any } },
          include: { items: true },
          orderBy: [{ offerAt: 'asc' }, { createdAt: 'asc' }],
        });
        return rows.map(toOrder);
      },
    },

    offers: {
      async create(input) {
        return (await prisma.jobOffer.create({ data: { ...input } as any })) as unknown as JobOffer;
      },
      async findById(id) {
        return (await prisma.jobOffer.findUnique({ where: { id } })) as unknown as JobOffer | null;
      },
      async update(id, patch) {
        return (await prisma.jobOffer.update({
          where: { id },
          data: patch as any,
        })) as unknown as JobOffer;
      },
      async listForOrder(orderId) {
        return (await prisma.jobOffer.findMany({
          where: { orderId },
          orderBy: { offeredAt: 'asc' },
        })) as unknown as JobOffer[];
      },
      async listByOutcome(outcome: JobOfferOutcome) {
        return (await prisma.jobOffer.findMany({
          where: { outcome: outcome as any },
        })) as unknown as JobOffer[];
      },
    },

    allocations: {
      async create(input) {
        return (await prisma.jobAllocation.create({
          data: { ...input },
        })) as unknown as JobAllocation;
      },
      async findById(id) {
        return (await prisma.jobAllocation.findUnique({
          where: { id },
        })) as unknown as JobAllocation | null;
      },
      async update(id, patch) {
        return (await prisma.jobAllocation.update({
          where: { id },
          data: patch as any,
        })) as unknown as JobAllocation;
      },
      async listForOrder(orderId) {
        return (await prisma.jobAllocation.findMany({
          where: { orderId },
          orderBy: { allocatedAt: 'asc' },
        })) as unknown as JobAllocation[];
      },
      async listByStatus(statuses) {
        return (await prisma.jobAllocation.findMany({
          where: { status: { in: [...statuses] } },
          orderBy: { allocatedAt: 'asc' },
        })) as unknown as JobAllocation[];
      },
      async listRecent(limit) {
        return (await prisma.jobAllocation.findMany({
          orderBy: { allocatedAt: 'desc' },
          take: limit,
        })) as unknown as JobAllocation[];
      },
    },

    payouts: {
      async create(input) {
        return (await prisma.runnerPayout.create({ data: { ...input } as any })) as any;
      },
      async findByOrderId(orderId) {
        return (await prisma.runnerPayout.findUnique({ where: { orderId } })) as any;
      },
      async listForRunner(runnerId) {
        return (await prisma.runnerPayout.findMany({ where: { runnerId } })) as any;
      },
    },

    sets: {
      async create(input) {
        const { items, ...rest } = input;
        const row = await prisma.set.create({
          data: { ...(rest as any), items: { create: items.map((item) => ({ ...item })) } },
          include: { items: true },
        });
        return toSet(row);
      },
      async findById(id) {
        const row = await prisma.set.findUnique({ where: { id }, include: { items: true } });
        return row ? toSet(row) : null;
      },
      async update(id, patch) {
        const row = await prisma.set.update({
          where: { id },
          data: patch as any,
          include: { items: true },
        });
        return toSet(row);
      },
      async listForShopper(shopperId) {
        const rows = await prisma.set.findMany({ where: { shopperId }, include: { items: true } });
        return rows.map(toSet);
      },
      async listActive() {
        const rows = await prisma.set.findMany({
          where: { active: true },
          include: { items: true },
        });
        return rows.map(toSet);
      },
    },

    oneTimeCodes: {
      async create(input) {
        return (await prisma.oneTimeCode.create({ data: { ...input } as any })) as any;
      },
      async findLatestUnconsumed(phone: string, role: AccountRole) {
        return (await prisma.oneTimeCode.findFirst({
          where: { phone, role: role as any, consumedAt: null },
          orderBy: { createdAt: 'desc' },
        })) as any;
      },
      async countSince(phone: string, since: Date) {
        return prisma.oneTimeCode.count({
          where: { phone, limitClearedAt: null, createdAt: { gte: since } },
        });
      },
      async update(id, patch) {
        return (await prisma.oneTimeCode.update({ where: { id }, data: patch as any })) as any;
      },
      async listSince(since) {
        return (await prisma.oneTimeCode.findMany({
          where: { limitClearedAt: null, createdAt: { gte: since } },
          orderBy: { createdAt: 'asc' },
        })) as any;
      },
      async clearLimits(phone, at) {
        // Unused codes are used up as well, so a new one is asked for.
        await prisma.oneTimeCode.updateMany({
          where: { phone, limitClearedAt: null, consumedAt: null },
          data: { consumedAt: at },
        });
        const { count } = await prisma.oneTimeCode.updateMany({
          where: { phone, limitClearedAt: null },
          data: { limitClearedAt: at },
        });
        return count;
      },
    },

    findRequests: {
      async create(input) {
        return (await prisma.findRequest.create({ data: input })) as any;
      },
      async findById(id) {
        return (await prisma.findRequest.findUnique({ where: { id } })) as any;
      },
      async update(id, patch) {
        return (await prisma.findRequest.update({ where: { id }, data: patch })) as any;
      },
      async listForShopper(shopperId) {
        return (await prisma.findRequest.findMany({
          where: { shopperId },
          orderBy: { createdAt: 'desc' },
        })) as any;
      },
      async listLooking() {
        return (await prisma.findRequest.findMany({
          where: { status: 'looking' },
          orderBy: { createdAt: 'asc' },
        })) as any;
      },
    },

    giftCards: {
      async create(input) {
        return (await prisma.giftCard.create({ data: input })) as any;
      },
      async findByCode(code) {
        return (await prisma.giftCard.findUnique({ where: { code } })) as any;
      },
      async redeem(id, shopperId, at) {
        // Only one person can ever use a card: the update only matches an unused one.
        const { count } = await prisma.giftCard.updateMany({
          where: { id, redeemedByShopperId: null },
          data: { redeemedByShopperId: shopperId, redeemedAt: at },
        });
        if (count === 0) return null;
        return (await prisma.giftCard.findUnique({ where: { id } })) as any;
      },
      async listBoughtBy(shopperId) {
        return (await prisma.giftCard.findMany({
          where: { buyerShopperId: shopperId },
          orderBy: { createdAt: 'desc' },
        })) as any;
      },
    },

    organisationEnquiries: {
      async create(input) {
        return (await prisma.organisationEnquiry.create({ data: input })) as any;
      },
      async list() {
        return (await prisma.organisationEnquiry.findMany({
          orderBy: { createdAt: 'desc' },
        })) as any;
      },
      async update(id, patch) {
        return (await prisma.organisationEnquiry.update({ where: { id }, data: patch })) as any;
      },
    },

    staffMembers: {
      async create(input) {
        return (await prisma.staffMember.create({ data: input })) as any;
      },
      async findById(id) {
        return (await prisma.staffMember.findUnique({ where: { id } })) as any;
      },
      async findByUsername(username) {
        return (await prisma.staffMember.findUnique({ where: { username } })) as any;
      },
      async list() {
        return (await prisma.staffMember.findMany({ orderBy: { createdAt: 'asc' } })) as any;
      },
      async update(id, patch) {
        return (await prisma.staffMember.update({ where: { id }, data: patch })) as any;
      },
    },

    partnerShops: {
      async create(input) {
        return (await prisma.partnerShop.create({ data: input })) as any;
      },
      async findById(id) {
        return (await prisma.partnerShop.findUnique({ where: { id } })) as any;
      },
      async findBySeedKey(seedKey) {
        return (await prisma.partnerShop.findUnique({ where: { seedKey } })) as any;
      },
      async findByAgreementReference(agreementReference) {
        return (await prisma.partnerShop.findUnique({ where: { agreementReference } })) as any;
      },
      async list() {
        return (await prisma.partnerShop.findMany({ orderBy: { createdAt: 'asc' } })) as any;
      },
      async update(id, patch) {
        return (await prisma.partnerShop.update({ where: { id }, data: patch })) as any;
      },
    },

    partnerProducts: {
      async create(input) {
        const { photo, ...rest } = input;
        return (await prisma.partnerProduct.create({
          data: { ...rest, photo: photo ? Buffer.from(photo) : null },
        })) as any;
      },
      async findById(id) {
        return (await prisma.partnerProduct.findUnique({ where: { id } })) as any;
      },
      async update(id, patch) {
        const { photo, ...rest } = patch;
        return (await prisma.partnerProduct.update({
          where: { id },
          data: {
            ...rest,
            ...(photo !== undefined ? { photo: photo ? Buffer.from(photo) : null } : {}),
          },
        })) as any;
      },
      async listForShop(partnerShopId) {
        return (await prisma.partnerProduct.findMany({
          where: { partnerShopId },
          orderBy: { createdAt: 'desc' },
        })) as any;
      },
      async listPending() {
        return (await prisma.partnerProduct.findMany({
          where: { status: 'pending' },
          orderBy: { createdAt: 'asc' },
        })) as any;
      },
    },

    partnerProductPhotos: {
      async create(input) {
        return (await prisma.partnerProductPhoto.create({ data: input })) as any;
      },
      async findById(id) {
        return (await prisma.partnerProductPhoto.findUnique({ where: { id } })) as any;
      },
      async update(id, patch) {
        return (await prisma.partnerProductPhoto.update({ where: { id }, data: patch })) as any;
      },
      async remove(id) {
        await prisma.partnerProductPhoto.deleteMany({ where: { id } });
      },
      async listForProduct(productId) {
        return (await prisma.partnerProductPhoto.findMany({
          where: { productId },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        })) as any;
      },
    },

    storedFiles: {
      async put(input) {
        const data = Buffer.from(input.data);
        await prisma.storedFile.upsert({
          where: { key: input.key },
          create: { key: input.key, contentType: input.contentType, data },
          update: { contentType: input.contentType, data },
        });
      },
      async get(key) {
        return (await prisma.storedFile.findUnique({ where: { key } })) as any;
      },
      async remove(key) {
        await prisma.storedFile.deleteMany({ where: { key } });
      },
    },

    businessUsers: {
      async create(input) {
        return (await prisma.businessUser.create({ data: input })) as any;
      },
      async findById(id) {
        return (await prisma.businessUser.findUnique({ where: { id } })) as any;
      },
      async findByUsername(username) {
        return (await prisma.businessUser.findUnique({ where: { username } })) as any;
      },
      async update(id, patch) {
        return (await prisma.businessUser.update({ where: { id }, data: patch })) as any;
      },
      async listFor(where) {
        return (await prisma.businessUser.findMany({
          where: {
            ...(where.partnerShopId !== undefined ? { partnerShopId: where.partnerShopId } : {}),
            ...(where.organisationId !== undefined ? { organisationId: where.organisationId } : {}),
          },
          orderBy: { createdAt: 'asc' },
        })) as any;
      },
    },

    partnerPayments: {
      async create(input) {
        return (await prisma.partnerPayment.create({ data: input })) as any;
      },
      async listForShop(partnerShopId) {
        return (await prisma.partnerPayment.findMany({
          where: { partnerShopId },
          orderBy: { paidAt: 'desc' },
        })) as any;
      },
      async findByReference(reference) {
        return (await prisma.partnerPayment.findUnique({ where: { reference } })) as any;
      },
    },

    serviceEnquiries: {
      async create(input) {
        return (await prisma.serviceEnquiry.create({ data: input })) as any;
      },
      async findById(id) {
        return (await prisma.serviceEnquiry.findUnique({ where: { id } })) as any;
      },
      async update(id, patch) {
        return (await prisma.serviceEnquiry.update({ where: { id }, data: patch })) as any;
      },
      async listForShop(partnerShopId) {
        return (await prisma.serviceEnquiry.findMany({
          where: { partnerShopId },
          orderBy: { createdAt: 'desc' },
        })) as any;
      },
      async listForShopper(shopperId) {
        return (await prisma.serviceEnquiry.findMany({
          where: { shopperId },
          orderBy: { createdAt: 'desc' },
        })) as any;
      },
    },

    spotlightMentions: {
      async create(input) {
        return (await prisma.spotlightMention.create({ data: input })) as any;
      },
      async listForShopperSince(shopperKey, since) {
        return (await prisma.spotlightMention.findMany({
          where: { shopperKey, at: { gte: since } },
        })) as any;
      },
      async countForShopSince(partnerShopId, since) {
        return prisma.spotlightMention.count({ where: { partnerShopId, at: { gte: since } } });
      },
    },

    analytics: {
      async record(input) {
        await prisma.analyticsEvent.create({ data: input });
      },
      async list(where) {
        return (await prisma.analyticsEvent.findMany({
          where: {
            at: { gte: where.since, ...(where.until ? { lt: where.until } : {}) },
            ...(where.kind ? { kind: where.kind } : {}),
          },
          orderBy: { at: 'asc' },
        })) as any;
      },
    },

    memory: {
      async remember(input) {
        return (await prisma.oziExchange.create({ data: input })) as any;
      },
      async list(where) {
        return (await prisma.oziExchange.findMany({
          where: {
            ...(where.verdict ? { verdict: where.verdict } : {}),
            ...(where.channel ? { channel: where.channel } : {}),
          },
          orderBy: { at: 'desc' },
          take: where.limit,
        })) as any;
      },
      async findById(id) {
        return (await prisma.oziExchange.findUnique({ where: { id } })) as any;
      },
      async judge(id, patch) {
        return (await prisma.oziExchange.update({ where: { id }, data: patch })) as any;
      },
      async listSince(since, limit) {
        return (await prisma.oziExchange.findMany({
          where: { at: { gte: since } },
          orderBy: { at: 'asc' },
          take: limit,
        })) as any;
      },
      async counts() {
        const [total, unrated, right, wrong] = await Promise.all([
          prisma.oziExchange.count(),
          prisma.oziExchange.count({ where: { verdict: 'unrated' } }),
          prisma.oziExchange.count({ where: { verdict: 'right' } }),
          prisma.oziExchange.count({ where: { verdict: 'wrong' } }),
        ]);
        return { total, unrated, right, wrong };
      },
      async listConversation(conversationKey, limit) {
        const rows = await prisma.oziExchange.findMany({
          where: { conversationKey },
          orderBy: { at: 'desc' },
          take: limit,
        });
        return rows.reverse() as any;
      },
      async listToReview(since, limit) {
        return (await prisma.oziExchange.findMany({
          where: {
            at: { gte: since },
            reviewedAt: null,
            OR: [{ verdict: 'wrong' }, { outcome: { in: [...REVIEW_OUTCOMES] } }],
          },
          orderBy: { at: 'asc' },
          take: limit,
        })) as any;
      },
      async markReviewed(ids, at) {
        if (ids.length === 0) return;
        await prisma.oziExchange.updateMany({
          where: { id: { in: ids } },
          data: { reviewedAt: at },
        });
      },
      async lastReviewedAt() {
        const row = await prisma.oziExchange.findFirst({
          where: { reviewedAt: { not: null } },
          orderBy: { reviewedAt: 'desc' },
          select: { reviewedAt: true },
        });
        return row?.reviewedAt ?? null;
      },
      async recordFelt(conversationKey, turn, feltMs) {
        const row = await prisma.oziExchange.findFirst({
          where: { conversationKey, turn },
          orderBy: { at: 'desc' },
          select: { id: true },
        });
        if (!row) return;
        await prisma.oziExchange.update({ where: { id: row.id }, data: { feltMs } });
      },
      async feltSince(since) {
        const rows = await prisma.oziExchange.findMany({
          where: { at: { gte: since }, feltMs: { not: null } },
          select: { feltMs: true, accountKind: true },
        });
        return rows.map((row) => ({ feltMs: row.feltMs as number, accountKind: row.accountKind }));
      },
    },

    learned: {
      async heard({ account, text, at }) {
        await prisma.learnedPhrase.upsert({
          where: { account_text: { account, text } },
          create: { account, text, firstHeardAt: at, lastHeardAt: at },
          update: { timesHeard: { increment: 1 }, lastHeardAt: at },
        });
      },
      async list(status) {
        return (await prisma.learnedPhrase.findMany({
          where: { status },
          orderBy: [{ timesHeard: 'desc' }, { lastHeardAt: 'desc' }],
          take: 500,
        })) as any;
      },
      async findById(id) {
        return (await prisma.learnedPhrase.findUnique({ where: { id } })) as any;
      },
      async findByText(account, text) {
        return (await prisma.learnedPhrase.findUnique({
          where: { account_text: { account, text } },
        })) as any;
      },
      async decide(id, patch) {
        return (await prisma.learnedPhrase.update({ where: { id }, data: patch })) as any;
      },
      async suggest(id, reply, at) {
        return (await prisma.learnedPhrase.update({
          where: { id },
          data: { suggestedReply: reply, suggestedAt: at },
        })) as any;
      },
    },

    income: {
      async record(input) {
        await prisma.incomeRecord.create({ data: input });
      },
      async list(where) {
        return (await prisma.incomeRecord.findMany({
          where: { at: { gte: where.since, ...(where.until ? { lt: where.until } : {}) } },
          orderBy: { at: 'asc' },
        })) as any;
      },
    },

    prices: {
      async record(input) {
        return (await prisma.priceSighting.create({ data: input })) as any;
      },
      async listForItem(catalogueItemId, limit) {
        return (await prisma.priceSighting.findMany({
          where: { catalogueItemId },
          orderBy: { seenAt: 'desc' },
          take: limit,
        })) as any;
      },
      async latest(limit) {
        return (await prisma.priceSighting.findMany({
          orderBy: { seenAt: 'desc' },
          take: limit,
        })) as any;
      },
      async countSince(source, since) {
        return prisma.priceSighting.count({ where: { source, seenAt: { gte: since } } });
      },
    },

    receiptPhotos: {
      async save(input) {
        const data = { ...input, data: Buffer.from(input.data) };
        return (await prisma.receiptPhoto.upsert({
          where: { orderId: input.orderId },
          create: data,
          update: { data: data.data, contentType: data.contentType, createdAt: data.createdAt },
        })) as any;
      },
      async findByOrderId(orderId) {
        const row = await prisma.receiptPhoto.findUnique({ where: { orderId } });
        return row ? ({ ...row, data: Buffer.from(row.data) } as any) : null;
      },
      async ordersWithPhotos(orderIds) {
        const rows = await prisma.receiptPhoto.findMany({
          where: { orderId: { in: orderIds } },
          select: { orderId: true },
        });
        return new Set(rows.map((row) => row.orderId));
      },
    },

    shopperFeedback: {
      async create(input) {
        return (await prisma.shopperFeedback.create({ data: input })) as any;
      },
      async findByOrderId(orderId) {
        return (await prisma.shopperFeedback.findUnique({ where: { orderId } })) as any;
      },
      async listSince(since) {
        return (await prisma.shopperFeedback.findMany({
          where: { createdAt: { gte: since } },
          orderBy: { createdAt: 'asc' },
        })) as any;
      },
    },
    shopReviews: {
      async create(input) {
        return (await prisma.shopReview.create({ data: input })) as any;
      },
      async findByOrderAndShop(orderId, partnerShopId) {
        return (await prisma.shopReview.findUnique({
          where: { orderId_partnerShopId: { orderId, partnerShopId } },
        })) as any;
      },
      async listForShopper(shopperId) {
        return (await prisma.shopReview.findMany({
          where: { shopperId },
          orderBy: { createdAt: 'desc' },
        })) as any;
      },
      async listByStatus(status) {
        return (await prisma.shopReview.findMany({
          where: { status },
          orderBy: { createdAt: 'asc' },
        })) as any;
      },
      async listBetween(since, until) {
        return (await prisma.shopReview.findMany({
          where: { createdAt: { gte: since, lt: until } },
          orderBy: { createdAt: 'asc' },
        })) as any;
      },
      async update(id, patch) {
        return (await prisma.shopReview.update({ where: { id }, data: patch })) as any;
      },
      async spend(input) {
        return (await prisma.reviewPointsSpend.create({ data: input })) as any;
      },
      async spentPoints(shopperId) {
        const total = await prisma.reviewPointsSpend.aggregate({
          where: { shopperId },
          _sum: { points: true },
        });
        return total._sum.points ?? 0;
      },
    },
    audit: {
      // Only create and read: nothing here changes or removes an entry, and the database
      // refuses to as well (migration 20261017090000_admin_audit_and_two_step).
      async record(input) {
        return (await prisma.auditEntry.create({ data: input })) as any;
      },
      async list(where) {
        const search = where.search?.trim() ?? '';
        const contains = (field: string) => ({
          [field]: { contains: search, mode: 'insensitive' as const },
        });
        return (await prisma.auditEntry.findMany({
          where: {
            ...(where.since || where.until
              ? {
                  at: {
                    ...(where.since ? { gte: where.since } : {}),
                    ...(where.until ? { lt: where.until } : {}),
                  },
                }
              : {}),
            ...(where.actorId ? { actorId: where.actorId } : {}),
            ...(where.target ? { target: where.target } : {}),
            ...(search
              ? {
                  OR: ['actorName', 'actorRole', 'action', 'target', 'detail', 'ip'].map(contains),
                }
              : {}),
          },
          orderBy: [{ at: 'desc' }, { id: 'desc' }],
          take: where.limit ?? 200,
        })) as any;
      },
    },

    ownerDesk: {
      async createMatter(input) {
        return (await prisma.ownerMatter.create({ data: input })) as any;
      },
      async findMatter(id) {
        return (await prisma.ownerMatter.findUnique({ where: { id } })) as any;
      },
      async findMattersFor(kind, subjectId) {
        return (await prisma.ownerMatter.findMany({
          where: { kind, subjectId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        })) as any;
      },
      async listUnsettled() {
        return (await prisma.ownerMatter.findMany({
          where: { status: { in: ['open', 'later'] } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        })) as any;
      },
      async listSettledSince(since) {
        return (await prisma.ownerMatter.findMany({
          where: {
            status: { in: ['decided', 'handled'] },
            OR: [{ decidedAt: { gte: since } }, { decidedAt: null, createdAt: { gte: since } }],
          },
          orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }],
        })) as any;
      },
      async updateMatter(id, patch) {
        return (await prisma.ownerMatter.update({ where: { id }, data: patch as any })) as any;
      },
      async createCall(input) {
        return (await prisma.ownerCall.create({ data: input })) as any;
      },
      async findCall(id) {
        return (await prisma.ownerCall.findUnique({ where: { id } })) as any;
      },
      async latestCalls(limit) {
        return (await prisma.ownerCall.findMany({
          orderBy: [{ placedAt: 'desc' }, { id: 'desc' }],
          take: limit,
        })) as any;
      },
      async updateCall(id, patch) {
        return (await prisma.ownerCall.update({ where: { id }, data: patch as any })) as any;
      },
    },

    companyContact: {
      async findThread(accountKind, accountId) {
        return (await prisma.inboxThread.findUnique({
          where: { accountKind_accountId: { accountKind, accountId } },
        })) as any;
      },
      async findThreadById(id) {
        return (await prisma.inboxThread.findUnique({ where: { id } })) as any;
      },
      async openThread(accountKind, accountId) {
        // Two messages at once can only ever make one thread.
        return (await prisma.inboxThread.upsert({
          where: { accountKind_accountId: { accountKind, accountId } },
          create: { accountKind, accountId },
          update: {},
        })) as any;
      },
      async listThreads() {
        return (await prisma.inboxThread.findMany({
          orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
        })) as any;
      },
      async updateThread(id, patch) {
        return (await prisma.inboxThread.update({ where: { id }, data: patch })) as any;
      },
      async addMessage(input) {
        return (await prisma.inboxMessage.create({ data: input })) as any;
      },
      async findMessage(id) {
        return (await prisma.inboxMessage.findUnique({ where: { id } })) as any;
      },
      async updateMessage(id, patch) {
        return (await prisma.inboxMessage.update({ where: { id }, data: patch as any })) as any;
      },
      async listMessages(threadId) {
        return (await prisma.inboxMessage.findMany({
          where: { threadId },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        })) as any;
      },
      async listStaffMessages(limit) {
        return (await prisma.inboxMessage.findMany({
          where: { fromStaff: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: limit,
        })) as any;
      },
      async deleteThreadFor(accountKind, accountId) {
        const thread = await prisma.inboxThread.findUnique({
          where: { accountKind_accountId: { accountKind, accountId } },
        });
        if (!thread) return 0;
        const [messages] = await prisma.$transaction([
          prisma.inboxMessage.deleteMany({ where: { threadId: thread.id } }),
          prisma.inboxThread.delete({ where: { id: thread.id } }),
        ]);
        return messages.count;
      },
      async createCode(input) {
        return (await prisma.staffContactCode.create({ data: input })) as any;
      },
      async listCodesFor(staffId, kind) {
        return (await prisma.staffContactCode.findMany({
          where: { staffId, kind },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        })) as any;
      },
      async updateCode(id, patch) {
        return (await prisma.staffContactCode.update({ where: { id }, data: patch })) as any;
      },
      async createCall(input) {
        return (await prisma.staffCall.create({ data: input })) as any;
      },
      async findCall(id) {
        return (await prisma.staffCall.findUnique({ where: { id } })) as any;
      },
      async findCallByRoomName(roomName) {
        return (await prisma.staffCall.findUnique({ where: { roomName } })) as any;
      },
      async updateCall(id, patch) {
        return (await prisma.staffCall.update({ where: { id }, data: patch as any })) as any;
      },
      async listCalls(limit) {
        return (await prisma.staffCall.findMany({
          orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
          take: limit,
        })) as any;
      },
      async listCallsFor(accountKind, accountId) {
        return (await prisma.staffCall.findMany({
          where: { accountKind, accountId },
          orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        })) as any;
      },
      async listRecordingsStartedBefore(before) {
        return (await prisma.staffCall.findMany({
          where: { recordingKey: { not: null }, startedAt: { lt: before } },
        })) as any;
      },
    },

    emailSummaries: {
      async save(input) {
        // Two sweeps at once can only ever keep one summary of an email.
        return (await prisma.emailSummary.upsert({
          where: { messageId: input.messageId },
          create: input,
          update: {},
        })) as any;
      },
      async findById(id) {
        return (await prisma.emailSummary.findUnique({ where: { id } })) as any;
      },
      async list(where) {
        return (await prisma.emailSummary.findMany({
          where: {
            ...(where.since ? { receivedAt: { gte: where.since } } : {}),
            ...(where.heard !== undefined ? { heard: where.heard } : {}),
            ...(where.important !== undefined ? { important: where.important } : {}),
            ...(where.mailbox !== undefined ? { mailbox: where.mailbox } : {}),
            ...(where.fromName?.trim()
              ? { fromName: { contains: where.fromName.trim(), mode: 'insensitive' as const } }
              : {}),
          },
          orderBy: { receivedAt: 'desc' },
          take: where.limit ?? 50,
        })) as any;
      },
      async markHeard(ids, at) {
        const result = await prisma.emailSummary.updateMany({
          where: { id: { in: [...ids] }, heard: false },
          data: { heard: true, heardAt: at },
        });
        return result.count;
      },
      async deleteBefore(before) {
        const result = await prisma.emailSummary.deleteMany({
          where: { receivedAt: { lt: before } },
        });
        return result.count;
      },
    },

    staffSightings: {
      async record(input) {
        return (await prisma.staffSighting.create({ data: input })) as any;
      },
      async latestForEach(staffIds) {
        if (staffIds.length === 0) return [];
        return (await prisma.staffSighting.findMany({
          where: { staffId: { in: [...staffIds] } },
          orderBy: { at: 'desc' },
          distinct: ['staffId'],
        })) as any;
      },
      async deleteBefore(before) {
        const result = await prisma.staffSighting.deleteMany({ where: { at: { lt: before } } });
        return result.count;
      },
    },

    ownerPreferences: {
      async get() {
        return (await prisma.ownerPreference.findUnique({ where: { key: 'owner' } })) as any;
      },
      async save(value) {
        return (await prisma.ownerPreference.upsert({
          where: { key: 'owner' },
          create: { ...value, key: 'owner' },
          update: value,
        })) as any;
      },
    },

    emails: {
      async findByMessageId(messageId) {
        return (await prisma.emailMessage.findUnique({ where: { messageId } })) as any;
      },
      async record(input) {
        // Two sweeps at once can only ever keep one record of an email.
        return (await prisma.emailMessage.upsert({
          where: { messageId: input.messageId },
          create: input,
          update: {},
        })) as any;
      },
    },

    postcodes: {
      async find(postcode) {
        return (await prisma.postcodePlace.findUnique({
          where: { postcode },
        })) as unknown as PostcodePlace | null;
      },
      async findMany(postcodes) {
        if (postcodes.length === 0) return [];
        return (await prisma.postcodePlace.findMany({
          where: { postcode: { in: [...postcodes] } },
        })) as unknown as PostcodePlace[];
      },
      async save(place) {
        const { postcode, ...rest } = place;
        return (await prisma.postcodePlace.upsert({
          where: { postcode },
          create: place,
          update: rest,
        })) as unknown as PostcodePlace;
      },
    },

    areas: {
      async list() {
        return (await prisma.area.findMany()) as unknown as AreaRecord[];
      },
      async find(area) {
        return (await prisma.area.findUnique({ where: { area } })) as unknown as AreaRecord | null;
      },
      async save(area, patch) {
        return (await prisma.area.upsert({
          where: { area },
          create: { ...patch, area },
          update: patch,
        })) as unknown as AreaRecord;
      },
    },

    areaWaiting: {
      async add(input) {
        return (await prisma.areaWaiting.upsert({
          where: { area_shopperId: { area: input.area, shopperId: input.shopperId } },
          create: input,
          update: {},
        })) as unknown as AreaWaiting;
      },
      async list() {
        return (await prisma.areaWaiting.findMany({
          orderBy: { createdAt: 'asc' },
        })) as unknown as AreaWaiting[];
      },
      async markTexted(id, at) {
        return (await prisma.areaWaiting.update({
          where: { id },
          data: { textedAt: at },
        })) as unknown as AreaWaiting;
      },
    },

    admin: {
      async listOrders(where) {
        const rows = await prisma.order.findMany({
          where: {
            ...(where.since || where.until
              ? {
                  createdAt: {
                    ...(where.since ? { gte: where.since } : {}),
                    ...(where.until ? { lt: where.until } : {}),
                  },
                }
              : {}),
            ...(where.statuses ? { status: { in: where.statuses } } : {}),
          },
          orderBy: { createdAt: 'desc' },
          take: where.limit ?? 200,
          include: { items: true },
        });
        return rows.map(toOrder);
      },
      async listShoppersCreated(where) {
        return (await prisma.shopper.findMany({
          where: { createdAt: { gte: where.since, ...(where.until ? { lt: where.until } : {}) } },
          orderBy: { createdAt: 'asc' },
        })) as unknown as Shopper[];
      },
      async searchShoppers(text, limit = 20) {
        const needle = text.trim();
        if (needle === '') return [];
        return (await prisma.shopper.findMany({
          where: {
            OR: [
              { displayName: { contains: needle, mode: 'insensitive' } },
              { handle: { contains: needle, mode: 'insensitive' } },
              { phone: { contains: needle } },
            ],
          },
          orderBy: { displayName: 'asc' },
          take: limit,
        })) as unknown as Shopper[];
      },
      async listProblemsDecided(where) {
        return (await prisma.problemReport.findMany({
          where: { decidedAt: { gte: where.since, ...(where.until ? { lt: where.until } : {}) } },
          orderBy: { decidedAt: 'asc' },
        })) as any;
      },
    },

    retention: {
      async eraseShopper(shopperId, at) {
        // One transaction: an account is either removed or left as it was, never half of each.
        await prisma.$transaction([
          prisma.order.updateMany({
            where: { shopperId },
            data: { ...erasedOrderPatch(at), paymentMethodId: null, setId: null } as any,
          }),
          prisma.set.deleteMany({ where: { shopperId } }),
          prisma.paymentMethod.deleteMany({ where: { shopperId } }),
          prisma.pushSubscription.deleteMany({ where: { shopperId } }),
          prisma.savedAddress.deleteMany({ where: { shopperId } }),
          prisma.householdCircleMember.deleteMany({ where: { shopperId } }),
          prisma.areaWaiting.deleteMany({ where: { shopperId } }),
          // The company inbox (ruling 77): the thread, and with it every message, goes too.
          prisma.inboxThread.deleteMany({
            where: { accountKind: 'shopper', accountId: shopperId },
          }),
          // A sent voucher's code goes with the account (30 October 2026).
          prisma.referralVoucher.updateMany({
            where: { accountKind: 'shopper', accountId: shopperId },
            data: { code: '', link: null, nextReminderAt: null, ringingUntil: null, erasedAt: at },
          }),
          // So do the documents sent with an Ambassador application (30 October 2026).
          // So do the bank details given for referral earnings (ruling 108).
          prisma.referralPayDetails.deleteMany({
            where: { accountKind: 'shopper', accountId: shopperId },
          }),
          prisma.ambassadorDocument.updateMany({
            where: { accountKind: 'shopper', accountId: shopperId },
            data: { image: null, contentType: null, shareCode: null, erasedAt: at },
          }),
          prisma.staffCall.updateMany({
            where: { accountKind: 'shopper', accountId: shopperId },
            data: { accountName: 'Closed account' },
          }),
          prisma.shopper.update({
            where: { id: shopperId },
            data: erasedShopperPatch(shopperId, at) as any,
          }),
        ]);
      },
      async eraseRunner(runnerId, at) {
        await prisma.$transaction([
          prisma.runnerDocument.deleteMany({ where: { runnerId } }),
          prisma.inboxThread.deleteMany({ where: { accountKind: 'runner', accountId: runnerId } }),
          prisma.referralVoucher.updateMany({
            where: { accountKind: 'runner', accountId: runnerId },
            data: { code: '', link: null, nextReminderAt: null, ringingUntil: null, erasedAt: at },
          }),
          // So do the bank details given for referral earnings (ruling 108).
          prisma.referralPayDetails.deleteMany({
            where: { accountKind: 'runner', accountId: runnerId },
          }),
          prisma.ambassadorDocument.updateMany({
            where: { accountKind: 'runner', accountId: runnerId },
            data: { image: null, contentType: null, shareCode: null, erasedAt: at },
          }),
          prisma.staffCall.updateMany({
            where: { accountKind: 'runner', accountId: runnerId },
            data: { accountName: 'Closed account' },
          }),
          prisma.runner.update({
            where: { id: runnerId },
            data: erasedRunnerPatch(runnerId, at) as any,
          }),
        ]);
      },
      async deleteRunnerChecksLeftBefore(before) {
        const result = await prisma.runnerCheck.deleteMany({
          where: { runner: { leftAt: { lt: before } } },
        });
        return result.count;
      },
      async deleteProblemEvidenceDecidedBefore(before) {
        const result = await prisma.problemEvidence.deleteMany({
          where: { report: { decidedAt: { lt: before } } },
        });
        return result.count;
      },
      async deleteAnalyticsBefore(before) {
        return (await prisma.analyticsEvent.deleteMany({ where: { at: { lt: before } } })).count;
      },
      async deleteCheckoutEventsBefore(before) {
        return (
          await prisma.analyticsEvent.deleteMany({
            where: { at: { lt: before }, kind: { startsWith: 'checkout_' } },
          })
        ).count;
      },
      async deleteExchangesBefore(before, only) {
        return (
          await prisma.oziExchange.deleteMany({
            where: { at: { lt: before }, ...(only === 'unrated' ? { verdict: 'unrated' } : {}) },
          })
        ).count;
      },
      async deleteSignInCodesBefore(before) {
        return (await prisma.oneTimeCode.deleteMany({ where: { createdAt: { lt: before } } }))
          .count;
      },
      async anonymiseOrdersBefore(before, at) {
        const result = await prisma.order.updateMany({
          where: { createdAt: { lt: before }, anonymisedAt: null },
          data: erasedOrderPatch(at) as any,
        });
        return result.count;
      },
      async deleteReceiptPhotosBefore(before) {
        const old = await prisma.order.findMany({
          where: { createdAt: { lt: before } },
          select: { id: true },
        });
        const result = await prisma.receiptPhoto.deleteMany({
          where: { orderId: { in: old.map((row) => row.id) } },
        });
        return result.count;
      },
    },

    async disconnect() {
      await prisma.$disconnect();
    },
  };
}
