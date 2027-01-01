/**
 * The data access contract.
 *
 * Routes and services never touch Prisma directly. They talk to this interface, which has
 * two implementations: `prismaRepository` over PostgreSQL, and `memoryRepository` for
 * tests and for running the API on a machine with no database yet.
 *
 * The point is not abstraction for its own sake. It is that the rules — a confirmation
 * before payment, five pounds to the Runner, no age restricted goods — can be proved by
 * tests that run anywhere, in a second, with no Docker and no network.
 */

import type {
  AccountRole,
  AreaRecord,
  AreaWaiting,
  PostcodePlace,
  AuditEntry,
  CardAuthorization,
  IncomeRecord,
  LearnedPhrase,
  AnalyticsEvent,
  PartnerPayment,
  SpotlightMention,
  BusinessUser,
  PartnerProduct,
  PartnerProductPhoto,
  PartnerShop,
  ServiceEnquiry,
  StaffMember,
  StoredFile,
  FindRequest,
  GiftCard,
  OrganisationEnquiry,
  CatalogueItem,
  HouseholdCircle,
  HouseholdCircleMember,
  ItemQuestion,
  JobAllocation,
  JobAllocationStatus,
  JobOffer,
  JobOfferOutcome,
  OneTimeCode,
  Order,
  OrderItem,
  Organisation,
  PaymentMethod,
  PushSubscription,
  SavedAddress,
  Call,
  CallLeg,
  PartnerOrderMessage,
  RunnerDocument,
  RunnerFeedback,
  ProblemReport,
  ProblemEvidence,
  RunnerRecovery,
  RecurringSet,
  PriceSighting,
  ReceiptPhoto,
  ReimbursementStatus,
  ShopperFeedback,
  TillStatus,
  Runner,
  RunnerCheck,
  RunnerPayout,
  RunnerSos,
  ReferralReward,
  Referral,
  ReferralKind,
  ReferralLevelReached,
  AmbassadorEntry,
  AmbassadorAgreement,
  AmbassadorClaim,
  AmbassadorPrize,
  Reminder,
  DeviceSighting,
  AmbassadorDocument,
  AmbassadorNote,
  AmbassadorWithdrawal,
  SetItem,
  Shopper,
  OziExchange,
  EmailRecord,
  EmailSummary,
  OwnerPreference,
  StaffSighting,
  OwnerCall,
  OwnerMatter,
  ReviewPointsSpend,
  ShopReview,
  InboxAccountKind,
  InboxMessage,
  InboxThread,
  ReferralEarning,
  ReferralPayDetails,
  ReferralPayment,
  ReferralVoucher,
  StaffCall,
  StaffCode,
  StaffCodeKind,
} from '../domain.js';
import type { OrderStatus } from '@aldilivery/core';

export type CreateShopper = Pick<Shopper, 'displayName' | 'handle' | 'phone'> &
  Partial<
    Pick<
      Shopper,
      | 'spokenCodeHash'
      | 'preferredLanguage'
      | 'doorstepProtocol'
      | 'deliveryAddress'
      | 'substitutionDefault'
      | 'budgetCapPence'
      | 'organisationId'
      | 'freeMonthUntil'
      | 'isDemo'
    >
  >;

export type CreateRunner = Pick<Runner, 'name' | 'phone'> &
  Partial<
    Pick<
      Runner,
      | 'vehicleType'
      | 'travelModes'
      | 'referralCode'
      | 'referredBy'
      | 'rightToWorkVerified'
      | 'criminalRecordCheckVerified'
      | 'stripeConnectedAccountId'
      | 'agreementAcceptedAt'
      | 'agreementVersion'
      | 'agreementChannel'
      | 'available'
      | 'latitude'
      | 'longitude'
      | 'isDemo'
      | 'homePostcode'
      | 'adultConfirmedAt'
      | 'facePhotoAcceptedAt'
    >
  >;

export type CreateOrganisation = Pick<Organisation, 'name' | 'contactName' | 'contactEmail'> &
  Partial<Pick<Organisation, 'contactPhone' | 'invoiceTerms' | 'postcode'>>;

export type CreateCatalogueItem = Pick<
  CatalogueItem,
  'name' | 'category' | 'estimatedPricePence' | 'source'
> &
  Partial<Pick<CatalogueItem, 'ageRestricted' | 'externalRef' | 'lastSeenAt'>>;

export type CreatePaymentMethod = Pick<
  PaymentMethod,
  'shopperId' | 'stripePaymentMethodId' | 'lastFour'
> &
  Partial<Pick<PaymentMethod, 'brand' | 'region' | 'isDefault'>>;

export type CreateOrderItem = Pick<OrderItem, 'name' | 'quantity' | 'estimatedPricePence'> &
  Partial<Pick<OrderItem, 'catalogueItemId' | 'note' | 'shopPricePence' | 'counterPricePence'>>;

/** The statuses of a booked order (ruling 78) that is not yet being shopped. */
/**
 * How an exchange ended badly, for Ozi's weekly self-review (31 October 2026): not answered,
 * refused, the thing not found, or the person gave up.
 */
export const REVIEW_OUTCOMES: readonly string[] = ['unanswered', 'refused', 'not-found', 'stopped'];

export const SCHEDULED_WAITING: readonly OrderStatus[] = [
  'confirmed',
  'paid',
  'offered',
  'accepted',
];

export type CreateOrder = Pick<
  Order,
  'shopperId' | 'goodsEstimatePence' | 'feePence' | 'totalEstimatePence' | 'deliveryAddress'
> &
  Partial<
    Pick<
      Order,
      | 'status'
      | 'setId'
      | 'paymentMethodId'
      | 'latitude'
      | 'longitude'
      | 'doorstepProtocolSnapshot'
      | 'spokenConfirmationAt'
      | 'confirmationChannel'
      | 'confirmationStatement'
      | 'paidBy'
      | 'bankReference'
      | 'doorWord'
      | 'setFireAt'
      | 'payerShopperId'
      | 'approvalStatus'
      | 'itemChargesPence'
      | 'allowanceExtraPence'
      | 'deliveryPlan'
      | 'runnerPaymentPence'
      | 'splitParentId'
      | 'splitPart'
      | 'splitOf'
      | 'splitMode'
      | 'splitPlannedAt'
      | 'basketGroupId'
      | 'basketPart'
      | 'basketOf'
      | 'extraDeliveryStatus'
      | 'isDemo'
      | 'deliveryDay'
      | 'deliveryWindow'
      | 'offerAt'
      | 'chargePlan'
      | 'chargeAt'
      | 'chargeNextTryAt'
      | 'chargeStatus'
      | 'restaurantShopId'
      | 'restaurantDiscountPercent'
      | 'note'
    >
  > & { items: CreateOrderItem[] };

export type CreateSetItem = Pick<SetItem, 'name' | 'quantity' | 'estimatedPricePence'> &
  Partial<Pick<SetItem, 'catalogueItemId'>>;

export type CreateRecurringSet = Pick<
  RecurringSet,
  'shopperId' | 'name' | 'deliveryAddress' | 'frequency' | 'dayOfWeek' | 'timeOfDay' | 'nextFireAt'
> &
  Partial<
    Pick<
      RecurringSet,
      | 'paymentMethodId'
      | 'timezone'
      | 'active'
      | 'latitude'
      | 'longitude'
      | 'autoSendAgreedAt'
      | 'autoSendStatement'
    >
  > & { items: CreateSetItem[] };

export type CreateJobOffer = Pick<
  JobOffer,
  'orderId' | 'runnerId' | 'expiresAt' | 'queuePosition'
> &
  Partial<Pick<JobOffer, 'distanceMiles' | 'chained' | 'allocated'>>;

export type CreateJobAllocation = Pick<
  JobAllocation,
  'orderId' | 'runnerId' | 'allocatedById' | 'allocatedByName' | 'allocatedAt'
> &
  Partial<Pick<JobAllocation, 'backupRunnerId' | 'allowEarly' | 'backupOfId'>>;

export type CreateRunnerPayout = Pick<
  RunnerPayout,
  'orderId' | 'runnerId' | 'earnedPence' | 'coolBagWithheldPence' | 'transferredPence'
> &
  Partial<Pick<RunnerPayout, 'stripeTransferId' | 'recoveryWithheldPence'>>;

export type CreateOneTimeCode = Pick<OneTimeCode, 'phone' | 'codeHash' | 'expiresAt'> &
  /** `createdAt` from the route's clock, so the limits count on the same clock they check. */
  Partial<Pick<OneTimeCode, 'role' | 'createdAt'>>;

export interface CatalogueSearchOptions {
  /** Rule Six. Defaults to false and no route may set it to true in version one. */
  includeAgeRestricted?: boolean;
  category?: string;
  limit?: number;
}

export interface Repository {
  shoppers: {
    create(input: CreateShopper): Promise<Shopper>;
    findById(id: string): Promise<Shopper | null>;
    findByPhone(phone: string): Promise<Shopper | null>;
    findByHandle(handle: string): Promise<Shopper | null>;
    update(id: string, patch: Partial<Shopper>): Promise<Shopper>;
    /** The owner of the family plan with this code. */
    findByFamilyCode(code: string): Promise<Shopper | null>;
    /** Everybody who has joined this Shopper's family plan, oldest first. */
    listFamily(ownerId: string): Promise<Shopper[]>;
    /** How many accounts were opened through this share link. */
    countJoinedVia(via: string): Promise<number>;
    /** Shoppers who came by a Shopper's or a Runner's own share link, oldest first. */
    listReferred(): Promise<Shopper[]>;
    /** How many Shopper accounts there are. */
    count(): Promise<number>;
    /** Closed accounts whose days to change their mind are over, not yet removed. */
    listDueForErasure(at: Date): Promise<Shopper[]>;
    /** Shoppers whose PIN is locked after wrong tries, still at this moment (ruling 81). */
    listPinLocked(at: Date): Promise<Shopper[]>;
    /**
     * Plans the Shopper chose to renew monthly, not cancelled, whose paid month ended by then
     * (payers only, never family members).
     */
    listPlansDue(at: Date): Promise<Shopper[]>;
    /** Shoppers on no plan whose free month ends between the two times, not yet reminded. */
    listFreeMonthEnding(from: Date, to: Date): Promise<Shopper[]>;
    /** Shoppers whose plan is paid up beyond then. */
    listOnPlan(at: Date): Promise<Shopper[]>;
  };

  runners: {
    create(input: CreateRunner): Promise<Runner>;
    findById(id: string): Promise<Runner | null>;
    findByPhone(phone: string): Promise<Runner | null>;
    findByReferralCode(code: string): Promise<Runner | null>;
    update(id: string, patch: Partial<Runner>): Promise<Runner>;
    /** Every Runner who is on shift, verified, and not already holding an offer. */
    listAvailable(): Promise<Runner[]>;
    /** Every Runner, oldest first. For the approval tool, not for offering jobs. */
    listAll(): Promise<Runner[]>;
    /** Removes a Runner and their checks and offers. Only for one who has never had an order. */
    delete(id: string): Promise<void>;
    /** The Runner whose spending card this is (Stripe Issuing), if any. */
    findByIssuingCardId(cardId: string): Promise<Runner | null>;
    /** Every Runner who has a spending card, oldest first. */
    listWithCards(): Promise<Runner[]>;
  };

  /**
   * Every use of a Runner's spending card: authorizations, approved or declined and why, and the
   * transactions that followed. One row per Stripe identifier.
   */
  cardAuthorizations: {
    /** Adds the row, or brings the one with the same Stripe identifier up to date. */
    upsert(input: Omit<CardAuthorization, 'id'>): Promise<CardAuthorization>;
    findByStripeId(stripeId: string): Promise<CardAuthorization | null>;
    /** Oldest first. */
    listForOrder(orderId: string): Promise<CardAuthorization[]>;
    /** Newest first, at most `limit`, optionally only the declined ones. */
    listRecent(where: { limit: number; declinedOnly?: boolean }): Promise<CardAuthorization[]>;
  };

  /** Addresses Shoppers have saved, beyond their home address. */
  savedAddresses: {
    create(input: Omit<SavedAddress, 'id'>): Promise<SavedAddress>;
    /** Oldest first, the order they were saved in. */
    listForShopper(shopperId: string): Promise<SavedAddress[]>;
    findById(id: string): Promise<SavedAddress | null>;
    delete(id: string): Promise<void>;
  };

  /** What Runners send in at sign-up, and what a person decided about each. */
  runnerDocuments: {
    create(
      input: Omit<RunnerDocument, 'id' | 'checkedAt' | 'checkPassed' | 'checkNote' | 'checkName'> &
        Partial<Pick<RunnerDocument, 'checkedAt' | 'checkPassed' | 'checkNote' | 'checkName'>>,
    ): Promise<RunnerDocument>;
    findById(id: string): Promise<RunnerDocument | null>;
    /** Newest first. */
    listForRunner(runnerId: string): Promise<RunnerDocument[]>;
    /** Waiting for a person, oldest first. */
    listSubmitted(): Promise<RunnerDocument[]>;
    update(id: string, patch: Partial<Omit<RunnerDocument, 'id'>>): Promise<RunnerDocument>;
  };
  /** Runners pressing SOS (Section M). */
  sos: {
    create(input: Omit<RunnerSos, 'id'>): Promise<RunnerSos>;
    findById(id: string): Promise<RunnerSos | null>;
    findByLinkCodeHash(hash: string): Promise<RunnerSos | null>;
    /** The SOS this Runner has on now, if any. */
    findActiveForRunner(runnerId: string): Promise<RunnerSos | null>;
    /** Every one still on, and any started since a moment. Newest first. */
    listSince(since: Date): Promise<RunnerSos[]>;
    update(id: string, patch: Partial<Omit<RunnerSos, 'id'>>): Promise<RunnerSos>;
  };

  /** The private referral reward (rulings 12 and 16): every one given, oldest first. */
  referralRewards: {
    create(input: Omit<ReferralReward, 'id'>): Promise<ReferralReward>;
    list(): Promise<ReferralReward[]>;
  };

  /**
   * Referral links for everybody (Anthony, 30 October 2026): who brought whom, one row per new
   * account, and the reward levels reached.
   */
  referrals: {
    /** Keeps it, unless this account already has a referrer: then null, and the first stays. */
    record(input: Omit<Referral, 'id'>): Promise<Referral | null>;
    findFor(joinedKind: ReferralKind, joinedId: string): Promise<Referral | null>;
    /** Oldest first. */
    listForReferrer(referrerKind: ReferralKind, referrerId: string): Promise<Referral[]>;
    /** Every referral, oldest first. */
    list(): Promise<Referral[]>;
    /** Keeps a level reached; the same level for the same person a second time gives null. */
    reachLevel(
      input: Omit<ReferralLevelReached, 'id' | 'toldAt' | 'givenAt' | 'givenBy'>,
    ): Promise<ReferralLevelReached | null>;
    findLevel(id: string): Promise<ReferralLevelReached | null>;
    /** Oldest first. */
    listLevels(): Promise<ReferralLevelReached[]>;
    /** Oldest first. */
    listLevelsFor(referrerKind: ReferralKind, referrerId: string): Promise<ReferralLevelReached[]>;
    updateLevel(
      id: string,
      patch: Partial<Pick<ReferralLevelReached, 'toldAt' | 'givenAt' | 'givenBy'>>,
    ): Promise<ReferralLevelReached>;
  };

  /**
   * Referral reward vouchers staff sent (Anthony, 30 October 2026): one a level reached. The code
   * is removed when the account is erased (`eraseFor`).
   */
  vouchers: {
    /** Keeps it; a second voucher for the same level gives null, and the first stays. */
    create(
      input: Pick<
        ReferralVoucher,
        | 'levelId'
        | 'accountKind'
        | 'accountId'
        | 'label'
        | 'rewardPence'
        | 'code'
        | 'link'
        | 'messageId'
        | 'sentById'
        | 'sentByName'
        | 'sentAt'
        | 'nextReminderAt'
      >,
    ): Promise<ReferralVoucher | null>;
    findById(id: string): Promise<ReferralVoucher | null>;
    findByLevel(levelId: string): Promise<ReferralVoucher | null>;
    /** Newest first. */
    listFor(accountKind: ReferralKind, accountId: string): Promise<ReferralVoucher[]>;
    /** Every one whose next reminder is due by `at`, oldest due first. */
    listDue(at: Date): Promise<ReferralVoucher[]>;
    update(
      id: string,
      patch: Partial<Omit<ReferralVoucher, 'id' | 'levelId' | 'accountKind' | 'accountId'>>,
    ): Promise<ReferralVoucher>;
    /** The account is erased: every code and link of theirs goes, and no more reminders. */
    eraseFor(accountKind: ReferralKind, accountId: string, at: Date): Promise<number>;
  };

  /**
   * Customer referral earnings (Anthony, 1 January 2027, ruling 108): what friends' orders
   * earned, the monthly payments, and how each person wants to be paid. The pay details go with
   * the account (`retention.eraseShopper`, `eraseRunner`, and the hourly sweep for a business).
   */
  referralEarnings: {
    /** Adds it; one with the same reference already there gives null, and nothing is added. */
    add(input: Omit<ReferralEarning, 'id' | 'disputedAt'>): Promise<ReferralEarning | null>;
    update(
      id: string,
      patch: Partial<Pick<ReferralEarning, 'amountPence' | 'disputedAt'>>,
    ): Promise<ReferralEarning>;
    /** Oldest first. */
    listFor(referrerKind: ReferralKind, referrerId: string): Promise<ReferralEarning[]>;
    listForOrder(orderId: string): Promise<ReferralEarning[]>;
    list(): Promise<ReferralEarning[]>;
    /** Puts it up, unless they already have one this month: then null. */
    createPayment(
      input: Pick<
        ReferralPayment,
        'referrerKind' | 'referrerId' | 'month' | 'amountPence' | 'method' | 'createdAt'
      >,
    ): Promise<ReferralPayment | null>;
    findPayment(id: string): Promise<ReferralPayment | null>;
    /**
     * Changes it only while it still stands at `from`, so two people deciding at once can only
     * ever decide it once. Null when it has moved on.
     */
    movePayment(
      id: string,
      from: ReferralPayment['status'],
      patch: Partial<
        Pick<
          ReferralPayment,
          'status' | 'method' | 'feePence' | 'decidedAt' | 'decidedBy' | 'paidAt' | 'paidBy'
        >
      >,
    ): Promise<ReferralPayment | null>;
    /** Newest first. */
    listPaymentsFor(referrerKind: ReferralKind, referrerId: string): Promise<ReferralPayment[]>;
    /** Newest first. */
    listPayments(): Promise<ReferralPayment[]>;
    savePayDetails(input: Omit<ReferralPayDetails, 'id'>): Promise<ReferralPayDetails>;
    findPayDetails(
      accountKind: ReferralKind,
      accountId: string,
    ): Promise<ReferralPayDetails | null>;
    listPayDetails(): Promise<ReferralPayDetails[]>;
    /** Gives whether there were any. */
    deletePayDetails(accountKind: ReferralKind, accountId: string): Promise<boolean>;
  };

  /**
   * What Ozi Ambassadors earned and were paid (Anthony, 30 October 2026). A pending share may
   * change with its order's final state (ruled the same day); nothing is ever removed.
   */
  ambassadors: {
    /**
     * Keeps their agreement to the Ambassador terms; a second time returns the first. A new one
     * is an application, "applied", unless a status is given (30 October 2026).
     */
    agree(
      input: Pick<AmbassadorAgreement, 'accountKind' | 'accountId' | 'agreedAt' | 'termsVersion'> &
        Partial<Pick<AmbassadorAgreement, 'status'>>,
    ): Promise<AmbassadorAgreement>;
    findAgreement(
      accountKind: ReferralKind,
      accountId: string,
    ): Promise<AmbassadorAgreement | null>;
    findAgreementById(id: string): Promise<AmbassadorAgreement | null>;
    /** The agreement with this public check code (31 October 2026), or null. */
    findAgreementByCheckCode(checkCode: string): Promise<AmbassadorAgreement | null>;
    /** Every agreement, oldest first: the staff Ambassadors page and the retention sweep. */
    listAgreements(): Promise<AmbassadorAgreement[]>;
    updateAgreement(
      id: string,
      patch: Partial<Omit<AmbassadorAgreement, 'id' | 'accountKind' | 'accountId'>>,
    ): Promise<AmbassadorAgreement>;
    /** Adds it; one with the same reference already there gives null, and nothing is added. */
    add(
      input: Omit<
        AmbassadorEntry,
        | 'id'
        | 'availableAt'
        | 'disputedAt'
        | 'cancelledAt'
        | 'cancelledPence'
        | 'cancelReason'
        | 'heldAt'
        | 'heldReason'
        | 'shareMultiplier'
      > &
        Partial<
          Pick<
            AmbassadorEntry,
            'availableAt' | 'disputedAt' | 'heldAt' | 'heldReason' | 'shareMultiplier'
          >
        >,
    ): Promise<AmbassadorEntry | null>;
    findByReference(reference: string): Promise<AmbassadorEntry | null>;
    /**
     * Only a share's worth, or a deduction's, as an order's final state changes; or the unpaid
     * part of a share cancelled when its Ambassador is removed for fraud (31 October 2026).
     */
    updateEntry(
      id: string,
      patch: Partial<
        Pick<
          AmbassadorEntry,
          | 'amountPence'
          | 'disputedAt'
          | 'cancelledAt'
          | 'cancelledPence'
          | 'cancelReason'
          | 'heldAt'
          | 'heldReason'
        >
      >,
    ): Promise<AmbassadorEntry>;
    /** Oldest first. */
    listFor(ambassadorKind: ReferralKind, ambassadorId: string): Promise<AmbassadorEntry[]>;
    /** Every share and deduction on this order, oldest first. */
    listForOrder(orderId: string): Promise<AmbassadorEntry[]>;
    /** Oldest first. */
    list(): Promise<AmbassadorEntry[]>;
    createWithdrawal(
      input: Omit<
        AmbassadorWithdrawal,
        'id' | 'decidedAt' | 'decidedBy' | 'stripeTransferId' | 'failure'
      >,
    ): Promise<AmbassadorWithdrawal>;
    findWithdrawal(id: string): Promise<AmbassadorWithdrawal | null>;
    updateWithdrawal(
      id: string,
      patch: Partial<
        Pick<
          AmbassadorWithdrawal,
          'status' | 'decidedAt' | 'decidedBy' | 'stripeTransferId' | 'failure'
        >
      >,
    ): Promise<AmbassadorWithdrawal>;
    /** Newest first. */
    listWithdrawalsFor(
      ambassadorKind: ReferralKind,
      ambassadorId: string,
    ): Promise<AmbassadorWithdrawal[]>;
  };

  /** Devices each account was seen using (31 October 2026): a random id the app keeps. */
  deviceSightings: {
    /** Notes the device with the account, once; a later sighting moves `lastSeenAt` on. */
    record(
      deviceId: string,
      accountKind: DeviceSighting['accountKind'],
      accountId: string,
      at: Date,
    ): Promise<void>;
    /** The device ids this account was seen with. */
    listForAccount(
      accountKind: DeviceSighting['accountKind'],
      accountId: string,
    ): Promise<string[]>;
  };

  /**
   * Ambassadors' claims to have brought a business in (Anthony, 31 October 2026), confirmed by the
   * business with a code sent to its own phone. The first confirmed claim wins.
   */
  ambassadorClaims: {
    create(
      input: Pick<AmbassadorClaim, 'partnerShopId' | 'ambassadorKind' | 'ambassadorId'> &
        Partial<
          Pick<
            AmbassadorClaim,
            'status' | 'codeHash' | 'codeExpiresAt' | 'codeSentAt' | 'confirmedAt' | 'refusedReason'
          >
        >,
    ): Promise<AmbassadorClaim>;
    findById(id: string): Promise<AmbassadorClaim | null>;
    /** Every claim on this business, oldest first. */
    listForShop(partnerShopId: string): Promise<AmbassadorClaim[]>;
    update(
      id: string,
      patch: Partial<Omit<AmbassadorClaim, 'id' | 'partnerShopId' | 'createdAt'>>,
    ): Promise<AmbassadorClaim>;
  };

  /**
   * The Top Ambassador of the month decisions (Anthony, 2 November 2026, ruling 91): one a month,
   * never changed once made.
   */
  ambassadorPrizes: {
    /** Records the month's decision; one already there for the month gives null, nothing added. */
    decide(input: Omit<AmbassadorPrize, 'id'>): Promise<AmbassadorPrize | null>;
    findByMonth(month: string): Promise<AmbassadorPrize | null>;
    /** Every decision, newest month first. */
    list(): Promise<AmbassadorPrize[]>;
  };

  /** Reminders for everyone (Anthony, 3 November 2026, ruling 93). */
  reminders: {
    create(
      input: Omit<Reminder, 'id' | 'status' | 'sentAt' | 'heardAt'> &
        Partial<Pick<Reminder, 'status' | 'sentAt' | 'heardAt'>>,
    ): Promise<Reminder>;
    findById(id: string): Promise<Reminder | null>;
    /** One account's reminders, soonest first. */
    listFor(accountKind: Reminder['accountKind'], accountId: string): Promise<Reminder[]>;
    /** Every scheduled reminder due at or before `at`, soonest first. */
    listDue(at: Date): Promise<Reminder[]>;
    update(id: string, patch: Partial<Omit<Reminder, 'id'>>): Promise<Reminder>;
  };

  /**
   * The documents sent with an Ambassador application (Anthony, 30 October 2026), newest first.
   * Kept while the person is an Ambassador and for 12 months after they stop (retention.ts).
   */
  ambassadorDocuments: {
    create(
      input: Omit<
        AmbassadorDocument,
        | 'id'
        | 'status'
        | 'checkedAt'
        | 'checkPassed'
        | 'checkNote'
        | 'checkName'
        | 'checkIssuedOn'
        | 'reviewNote'
        | 'reviewedBy'
        | 'reviewedAt'
        | 'erasedAt'
      >,
    ): Promise<AmbassadorDocument>;
    findById(id: string): Promise<AmbassadorDocument | null>;
    /** Newest first. */
    listForAgreement(agreementId: string): Promise<AmbassadorDocument[]>;
    /** Waiting to be decided, oldest first. */
    listSubmitted(): Promise<AmbassadorDocument[]>;
    update(
      id: string,
      patch: Partial<Omit<AmbassadorDocument, 'id' | 'agreementId' | 'accountKind' | 'accountId'>>,
    ): Promise<AmbassadorDocument>;
    /** Removes every file and share code of theirs, keeping that a document was sent. */
    eraseFor(accountKind: ReferralKind, accountId: string, at: Date): Promise<number>;
  };

  /**
   * The short notes kept after an Ambassador is declined or removed for fraud (Anthony, 31
   * October 2026): to enforce the wait, the fraud bar, and to spot a false identity.
   */
  ambassadorNotes: {
    create(input: Omit<AmbassadorNote, 'id'>): Promise<AmbassadorNote>;
    /** Every note, oldest first. */
    list(): Promise<AmbassadorNote[]>;
    /** Removes every note whose `deleteAfter` is at or before `at`; a fraud bar never goes. */
    deleteDue(at: Date): Promise<number>;
  };

  runnerFeedback: {
    create(input: Omit<RunnerFeedback, 'id'>): Promise<RunnerFeedback>;
    /** Newest first. */
    list(): Promise<RunnerFeedback[]>;
  };

  /** Problems with orders, their evidence, and what Runners found at fault repay. */
  problems: {
    create(input: Omit<ProblemReport, 'id'>): Promise<ProblemReport>;
    findById(id: string): Promise<ProblemReport | null>;
    listForOrder(orderId: string): Promise<ProblemReport[]>;
    /** Open ones, the soonest due first. */
    listOpen(): Promise<ProblemReport[]>;
    update(id: string, patch: Partial<Omit<ProblemReport, 'id'>>): Promise<ProblemReport>;
  };
  problemEvidence: {
    create(input: Omit<ProblemEvidence, 'id'>): Promise<ProblemEvidence>;
    findById(id: string): Promise<ProblemEvidence | null>;
    listForReport(reportId: string): Promise<ProblemEvidence[]>;
  };
  recoveries: {
    create(input: Omit<RunnerRecovery, 'id'>): Promise<RunnerRecovery>;
    /** Still owed (not fully recovered, not written off), oldest first. */
    listOutstanding(runnerId: string): Promise<RunnerRecovery[]>;
    /** Still owed, by every Runner, oldest first. */
    listAllOutstanding(): Promise<RunnerRecovery[]>;
    update(id: string, patch: Partial<Omit<RunnerRecovery, 'id'>>): Promise<RunnerRecovery>;
  };

  /** In-app calls (Section F) and each person's part in them. */
  calls: {
    create(input: Omit<Call, 'id'>): Promise<Call>;
    findById(id: string): Promise<Call | null>;
    findByRoomName(roomName: string): Promise<Call | null>;
    /** The call about this order that has not ended, if there is one. */
    findOpenForOrder(orderId: string): Promise<Call | null>;
    /** Calls whose charge is still to be taken (pending or outstanding), oldest first. */
    listChargesDue(shopperId: string): Promise<Call[]>;
    update(id: string, patch: Partial<Omit<Call, 'id'>>): Promise<Call>;
  };
  /**
   * The short set messages a Shop Partner sent the Runner of an order (ruling 97). Only ever
   * added to.
   */
  partnerMessages: {
    create(input: Omit<PartnerOrderMessage, 'id'>): Promise<PartnerOrderMessage>;
    /** Oldest first. */
    listForOrder(orderId: string): Promise<PartnerOrderMessage[]>;
  };

  /** Speakable public IDs (ruling 97): whether one is already somebody's, of any kind. */
  publicIds: {
    inUse(id: string): Promise<boolean>;
  };

  callLegs: {
    create(input: Omit<CallLeg, 'id'>): Promise<CallLeg>;
    findById(id: string): Promise<CallLeg | null>;
    listForCall(callId: string): Promise<CallLeg[]>;
    findByInviteCodeHash(hash: string): Promise<CallLeg | null>;
    update(id: string, patch: Partial<Omit<CallLeg, 'id'>>): Promise<CallLeg>;
  };

  /**
   * The devices a Shopper, or a staff member (the owner, ruling 79), has allowed to show
   * notifications.
   */
  pushSubscriptions: {
    /**
     * One row per device address: saving an address again moves it to this Shopper, or to this
     * staff member, and keeps the other one's claim on the same device.
     */
    save(
      input: Pick<PushSubscription, 'endpoint' | 'p256dh' | 'auth' | 'createdAt'> &
        (
          | { shopperId: string; staffId?: never; runnerId?: never }
          | { staffId: string; shopperId?: never; runnerId?: never }
          | { runnerId: string; shopperId?: never; staffId?: never }
        ),
    ): Promise<PushSubscription>;
    listForShopper(shopperId: string): Promise<PushSubscription[]>;
    listForStaff(staffId: string): Promise<PushSubscription[]>;
    /** A Runner's devices, for a job the office sends them (ruling 80). */
    listForRunner(runnerId: string): Promise<PushSubscription[]>;
    deleteByEndpoint(endpoint: string): Promise<void>;
  };

  /** A Runner's questions to a Shopper about things they cannot find. */
  itemQuestions: {
    create(
      input: Pick<ItemQuestion, 'orderId' | 'orderItemId' | 'askedAt'> &
        Partial<Pick<ItemQuestion, 'callId' | 'callAttempts' | 'lastRangAt' | 'callState'>>,
    ): Promise<ItemQuestion>;
    findById(id: string): Promise<ItemQuestion | null>;
    /** Oldest first. */
    listForOrder(orderId: string): Promise<ItemQuestion[]>;
    /** Questions whose call is still going (`callState` "calling"), for the ringing sweep. */
    listRinging(): Promise<ItemQuestion[]>;
    update(id: string, patch: Partial<ItemQuestion>): Promise<ItemQuestion>;
  };

  /** The record of checks made on Runners. Only ever added to. */
  runnerChecks: {
    create(input: Omit<RunnerCheck, 'id'>): Promise<RunnerCheck>;
    /** Oldest first. */
    listForRunner(runnerId: string): Promise<RunnerCheck[]>;
  };

  organisations: {
    create(input: CreateOrganisation): Promise<Organisation>;
    findById(id: string): Promise<Organisation | null>;
    listServiceUsers(organisationId: string): Promise<Shopper[]>;
    findByJoinCode(code: string): Promise<Organisation | null>;
    /** Oldest first. */
    list(): Promise<Organisation[]>;
    update(id: string, patch: Partial<Omit<Organisation, 'id'>>): Promise<Organisation>;
  };

  circles: {
    create(name: string): Promise<HouseholdCircle>;
    addMember(
      circleId: string,
      shopperId: string,
      consent: {
        consentGivenAt: Date | null;
        consentMethod: string | null;
        consentRecordedBy: string | null;
        canOrderForOthers: boolean;
      },
    ): Promise<HouseholdCircleMember>;
    listMembers(circleId: string): Promise<HouseholdCircleMember[]>;
  };

  catalogue: {
    create(input: CreateCatalogueItem): Promise<CatalogueItem>;
    findById(id: string): Promise<CatalogueItem | null>;
    findManyByIds(ids: string[]): Promise<CatalogueItem[]>;
    search(query: string, options?: CatalogueSearchOptions): Promise<CatalogueItem[]>;
    update(id: string, patch: Partial<Omit<CatalogueItem, 'id'>>): Promise<CatalogueItem>;
  };

  paymentMethods: {
    create(input: CreatePaymentMethod): Promise<PaymentMethod>;
    findById(id: string): Promise<PaymentMethod | null>;
    listForShopper(shopperId: string): Promise<PaymentMethod[]>;
  };

  orders: {
    create(input: CreateOrder): Promise<Order>;
    findById(id: string): Promise<Order | null>;
    update(id: string, patch: Partial<Omit<Order, 'items'>>): Promise<Order>;
    updateItem(itemId: string, patch: Partial<OrderItem>): Promise<OrderItem>;
    /** Add an item to an order (ruling 61: a tiny extra carried by the first Runner). */
    addItem(orderId: string, item: CreateOrderItem): Promise<OrderItem>;
    /** A Shopper's whole orders. The parts of a split order are not among them (ruling 60). */
    listForShopper(shopperId: string): Promise<Order[]>;
    /**
     * The parts a split order became, part 1 first (ruling 60). A part replaced when the rest of
     * the order was planned again (ruling 61) is cancelled and not among them.
     */
    listParts(parentId: string): Promise<Order[]>;
    listByStatus(status: OrderStatus): Promise<Order[]>;
    listByPool(poolId: string): Promise<Order[]>;
    /** Orders whose Runner is paid back for the shopping, by where that has got to (ruling 55). */
    listByReimbursementStatus(status: ReimbursementStatus): Promise<Order[]>;
    /** How many orders a Runner has ever been given, of any status. */
    countForRunner(runnerId: string): Promise<number>;
    /** Every order a Runner has been given, newest first. */
    listForRunner(runnerId: string): Promise<Order[]>;
    /** Orders whose till total a person must settle with the Shopper, or has. Newest first. */
    listByTillStatus(status: TillStatus): Promise<Order[]>;
    /** The order a Set placed for one occurrence, if it placed one. */
    findBySetOccurrence(setId: string, fireAt: Date): Promise<Order | null>;
    /**
     * Orders booked for a later day (ruling 78) that are not yet being shopped: with a delivery
     * day, and confirmed (waiting for payment), paid, offered or accepted. Soonest first.
     */
    listScheduled(): Promise<Order[]>;
    /**
     * A Shop Partner's orders (ruling 97): every order placed since `since` that is a restaurant
     * order from the shop, or carries a line whose catalogue entry is one of the shop's own
     * (`catalogueItemIds`). Newest first.
     */
    listForPartnerShop(where: {
      shopId: string;
      catalogueItemIds: readonly string[];
      since: Date;
    }): Promise<Order[]>;
  };

  offers: {
    create(input: CreateJobOffer): Promise<JobOffer>;
    findById(id: string): Promise<JobOffer | null>;
    update(id: string, patch: Partial<JobOffer>): Promise<JobOffer>;
    listForOrder(orderId: string): Promise<JobOffer[]>;
    listByOutcome(outcome: JobOfferOutcome): Promise<JobOffer[]>;
  };

  /**
   * Jobs the office sent straight to a chosen Runner, outside the queue (ruling 80). Only ever
   * added to and moved on; each one is the record of who sent which order to whom, and when.
   */
  allocations: {
    create(input: CreateJobAllocation): Promise<JobAllocation>;
    findById(id: string): Promise<JobAllocation | null>;
    update(id: string, patch: Partial<Omit<JobAllocation, 'id'>>): Promise<JobAllocation>;
    /** Oldest first. */
    listForOrder(orderId: string): Promise<JobAllocation[]>;
    /** Oldest first: a Runner's allocated queue is in the order the jobs were sent. */
    listByStatus(statuses: readonly JobAllocationStatus[]): Promise<JobAllocation[]>;
    /** The newest first, at most `limit`: what the office sent lately. */
    listRecent(limit: number): Promise<JobAllocation[]>;
  };

  payouts: {
    create(input: CreateRunnerPayout): Promise<RunnerPayout>;
    findByOrderId(orderId: string): Promise<RunnerPayout | null>;
    listForRunner(runnerId: string): Promise<RunnerPayout[]>;
  };

  sets: {
    create(input: CreateRecurringSet): Promise<RecurringSet>;
    findById(id: string): Promise<RecurringSet | null>;
    update(id: string, patch: Partial<Omit<RecurringSet, 'items'>>): Promise<RecurringSet>;
    listForShopper(shopperId: string): Promise<RecurringSet[]>;
    listActive(): Promise<RecurringSet[]>;
  };

  oneTimeCodes: {
    create(input: CreateOneTimeCode): Promise<OneTimeCode>;
    findLatestUnconsumed(phone: string, role: AccountRole): Promise<OneTimeCode | null>;
    /** How many codes were made for this number since a moment. Limits what a text costs. */
    countSince(phone: string, since: Date): Promise<number>;
    update(id: string, patch: Partial<OneTimeCode>): Promise<OneTimeCode>;
    /**
     * Codes made since a moment that still count towards the limits, oldest first: to find the
     * numbers that have reached them (ruling 81).
     */
    listSince(since: Date): Promise<OneTimeCode[]>;
    /**
     * Clears the limits on codes to this number (ruling 81): every code made for it stops
     * counting, and any not yet used is used up, so a new one is asked for. Gives how many.
     */
    clearLimits(phone: string, at: Date): Promise<number>;
  };

  /** Ozi Finds It. */
  findRequests: {
    create(
      input: Pick<FindRequest, 'shopperId' | 'description' | 'feePence' | 'chargeId'>,
    ): Promise<FindRequest>;
    findById(id: string): Promise<FindRequest | null>;
    update(id: string, patch: Partial<Omit<FindRequest, 'id'>>): Promise<FindRequest>;
    /** Newest first. */
    listForShopper(shopperId: string): Promise<FindRequest[]>;
    /** Still being looked for, oldest first. */
    listLooking(): Promise<FindRequest[]>;
  };

  giftCards: {
    create(
      input: Pick<
        GiftCard,
        'code' | 'amountPence' | 'buyerShopperId' | 'chargeId' | 'recipientName' | 'message'
      >,
    ): Promise<GiftCard>;
    findByCode(code: string): Promise<GiftCard | null>;
    /** Marks it used, only if nobody has used it yet. Null when somebody already had. */
    redeem(id: string, shopperId: string, at: Date): Promise<GiftCard | null>;
    /** Newest first. */
    listBoughtBy(shopperId: string): Promise<GiftCard[]>;
  };

  organisationEnquiries: {
    create(
      input: Omit<
        OrganisationEnquiry,
        'id' | 'handled' | 'createdAt' | 'kind' | 'termsAgreedAt' | 'termsVersion' | 'joinedVia'
      > &
        Partial<Pick<OrganisationEnquiry, 'kind' | 'termsAgreedAt' | 'termsVersion' | 'joinedVia'>>,
    ): Promise<OrganisationEnquiry>;
    /** Newest first. */
    list(): Promise<OrganisationEnquiry[]>;
    update(id: string, patch: { handled: boolean }): Promise<OrganisationEnquiry>;
  };

  /** The people who run the service, each with their own admin sign-in. */
  staffMembers: {
    create(
      input: Pick<StaffMember, 'name' | 'username' | 'passwordHash' | 'role'> &
        Partial<Pick<StaffMember, 'isOwner' | 'passcodeHash' | 'mustChangePassword'>>,
    ): Promise<StaffMember>;
    findById(id: string): Promise<StaffMember | null>;
    findByUsername(username: string): Promise<StaffMember | null>;
    /** Oldest first. */
    list(): Promise<StaffMember[]>;
    update(id: string, patch: Partial<Omit<StaffMember, 'id'>>): Promise<StaffMember>;
  };

  partnerShops: {
    create(
      input: Pick<PartnerShop, 'name' | 'address' | 'telephone' | 'about' | 'monthlyPence'> &
        Partial<
          Pick<
            PartnerShop,
            | 'kind'
            | 'status'
            | 'plan'
            | 'freeForever'
            | 'termsAgreedAt'
            | 'termsVersion'
            | 'source'
            | 'seedKey'
            | 'postcode'
            | 'hours'
            | 'contactName'
            | 'mobile'
            | 'email'
            | 'approvedAt'
            | 'cuisines'
            | 'specialities'
            | 'categories'
            | 'convenience'
            | 'ofstedNumber'
            | 'ambassadorKind'
            | 'ambassadorId'
            | 'branchOfShopId'
            | 'agreedDiscountPercent'
            | 'agreedMarkupPercent'
            | 'agreementReference'
            | 'proposedMarkupPercent'
            | 'proposedDiscountPercent'
            | 'ownerAgreedName'
          >
        >,
    ): Promise<PartnerShop>;
    findById(id: string): Promise<PartnerShop | null>;
    findBySeedKey(seedKey: string): Promise<PartnerShop | null>;
    /** The shop whose printed Shop Partner agreement sheet has this reference (30 October 2026). */
    findByAgreementReference(reference: string): Promise<PartnerShop | null>;
    /** Oldest first. */
    list(): Promise<PartnerShop[]>;
    update(id: string, patch: Partial<Omit<PartnerShop, 'id'>>): Promise<PartnerShop>;
  };

  /** A Shopper asking a service for a quote or a call back (ruling 65). */
  serviceEnquiries: {
    create(
      input: Pick<
        ServiceEnquiry,
        'partnerShopId' | 'shopperId' | 'productId' | 'kind' | 'message' | 'contact'
      >,
    ): Promise<ServiceEnquiry>;
    findById(id: string): Promise<ServiceEnquiry | null>;
    update(id: string, patch: Partial<Omit<ServiceEnquiry, 'id'>>): Promise<ServiceEnquiry>;
    /** Newest first. */
    listForShop(partnerShopId: string): Promise<ServiceEnquiry[]>;
    /** Newest first. */
    listForShopper(shopperId: string): Promise<ServiceEnquiry[]>;
  };

  partnerProducts: {
    create(
      input: Pick<
        PartnerProduct,
        'partnerShopId' | 'name' | 'pricePence' | 'tags' | 'expiresOn' | 'photo' | 'photoType'
      > &
        Partial<
          Pick<
            PartnerProduct,
            | 'durationMinutes'
            | 'barcode'
            | 'priceEstimated'
            | 'description'
            | 'categoryId'
            | 'unitQuantity'
            | 'unitKind'
            | 'allergens'
            | 'allergensGiven'
            | 'featured'
            | 'sortOrder'
            | 'variantGroupId'
            | 'variantLabel'
          >
        >,
    ): Promise<PartnerProduct>;
    findById(id: string): Promise<PartnerProduct | null>;
    update(id: string, patch: Partial<Omit<PartnerProduct, 'id'>>): Promise<PartnerProduct>;
    /** Newest first. */
    listForShop(partnerShopId: string): Promise<PartnerProduct[]>;
    /** Waiting for a person, oldest first. */
    listPending(): Promise<PartnerProduct[]>;
  };

  /** The photos of partners' products (ruling 96), by position, the first the cover. */
  partnerProductPhotos: {
    create(input: Omit<PartnerProductPhoto, 'id' | 'createdAt'>): Promise<PartnerProductPhoto>;
    findById(id: string): Promise<PartnerProductPhoto | null>;
    update(
      id: string,
      patch: Partial<Pick<PartnerProductPhoto, 'position' | 'note'>>,
    ): Promise<PartnerProductPhoto>;
    remove(id: string): Promise<void>;
    /** In position order. */
    listForProduct(productId: string): Promise<PartnerProductPhoto[]>;
  };

  /** Files kept in the database when no object storage is set up (ruling 96). */
  storedFiles: {
    put(input: Omit<StoredFile, 'createdAt'>): Promise<void>;
    get(key: string): Promise<StoredFile | null>;
    remove(key: string): Promise<void>;
  };

  businessUsers: {
    create(
      input: Pick<
        BusinessUser,
        | 'kind'
        | 'partnerShopId'
        | 'organisationId'
        | 'name'
        | 'office'
        | 'username'
        | 'passwordHash'
      >,
    ): Promise<BusinessUser>;
    findById(id: string): Promise<BusinessUser | null>;
    findByUsername(username: string): Promise<BusinessUser | null>;
    update(id: string, patch: Partial<Omit<BusinessUser, 'id'>>): Promise<BusinessUser>;
    listFor(where: { partnerShopId?: string; organisationId?: string }): Promise<BusinessUser[]>;
  };

  partnerPayments: {
    create(
      input: Omit<PartnerPayment, 'id' | 'reference'> & Partial<Pick<PartnerPayment, 'reference'>>,
    ): Promise<PartnerPayment>;
    /** Newest first. */
    listForShop(partnerShopId: string): Promise<PartnerPayment[]>;
    findByReference(reference: string): Promise<PartnerPayment | null>;
  };

  spotlightMentions: {
    create(input: Omit<SpotlightMention, 'id'>): Promise<SpotlightMention>;
    /** Mentions to one Shopper since a moment, of any shop. */
    listForShopperSince(shopperKey: string, since: Date): Promise<SpotlightMention[]>;
    countForShopSince(partnerShopId: string, since: Date): Promise<number>;
  };

  /** Business analysis: written once, never changed. */
  analytics: {
    record(input: Omit<AnalyticsEvent, 'id'>): Promise<void>;
    /** Oldest first, between two moments, optionally of one kind. */
    list(where: {
      since: Date;
      until?: Date;
      kind?: AnalyticsEvent['kind'];
    }): Promise<AnalyticsEvent[]>;
  };

  /** Money in and out, by gateway. */
  /** What Ozi could not answer, waiting for a person (ruling 49). */
  learned: {
    /** Counts it once more, or keeps it for the first time, whatever was decided before. */
    heard(input: { account: string; text: string; at: Date }): Promise<void>;
    list(status: LearnedPhrase['status']): Promise<LearnedPhrase[]>;
    findById(id: string): Promise<LearnedPhrase | null>;
    findByText(account: string, text: string): Promise<LearnedPhrase | null>;
    decide(
      id: string,
      patch: Pick<LearnedPhrase, 'status' | 'reply' | 'decidedBy' | 'decidedAt'>,
    ): Promise<LearnedPhrase>;
    /** Ozi's own suggested answer (31 October 2026), kept beside the question for a person. */
    suggest(id: string, reply: string, at: Date): Promise<LearnedPhrase>;
  };

  /**
   * Ozi's memory (ruling 68): every exchange, for people to judge in the admin panel and for a
   * language model to learn from later. Written once; only the verdict is ever changed.
   */
  memory: {
    remember(input: Omit<OziExchange, 'id'>): Promise<OziExchange>;
    /** Newest first. */
    list(where: {
      verdict?: OziExchange['verdict'];
      channel?: OziExchange['channel'];
      limit: number;
    }): Promise<OziExchange[]>;
    findById(id: string): Promise<OziExchange | null>;
    judge(
      id: string,
      patch: Pick<OziExchange, 'verdict' | 'betterReply' | 'ratedBy' | 'ratedAt'>,
    ): Promise<OziExchange>;
    /** Oldest first, from a moment: the training export. */
    listSince(since: Date, limit: number): Promise<OziExchange[]>;
    counts(): Promise<{ total: number; unrated: number; right: number; wrong: number }>;
    /** One conversation's latest turns, oldest first, so Ozi follows the thread (31 October 2026). */
    listConversation(conversationKey: string, limit: number): Promise<OziExchange[]>;
    /**
     * For Ozi's weekly self-review: exchanges since a moment, not yet reviewed, that were rated
     * wrong, went unanswered, or ended badly (refused, not found, stopped); oldest first.
     */
    listToReview(since: Date, limit: number): Promise<OziExchange[]>;
    markReviewed(ids: string[], at: Date): Promise<void>;
    /** When the self-review last looked at anything, or null. */
    lastReviewedAt(): Promise<Date | null>;
    /**
     * The delay the person felt (ruling 92), reported by the app after the turn: written on the
     * latest exchange of that conversation and turn. Nothing when there is no such exchange.
     */
    recordFelt(conversationKey: string, turn: number, feltMs: number): Promise<void>;
    /** Every felt delay reported since a moment, with who was speaking, for the summary. */
    feltSince(since: Date): Promise<Array<{ feltMs: number; accountKind: string | null }>>;
  };

  income: {
    record(input: Omit<IncomeRecord, 'id'>): Promise<void>;
    /** Oldest first. */
    list(where: { since: Date; until?: Date }): Promise<IncomeRecord[]>;
  };

  /** Prices seen for things (ruling 72): receipts, the open price database, web lookups. */
  prices: {
    record(input: Omit<PriceSighting, 'id'>): Promise<PriceSighting>;
    /** Newest first. */
    listForItem(catalogueItemId: string, limit: number): Promise<PriceSighting[]>;
    /** Newest first, for the admin panel. */
    latest(limit: number): Promise<PriceSighting[]>;
    countSince(source: PriceSighting['source'], since: Date): Promise<number>;
  };

  /** Photos of till receipts, one per order. */
  receiptPhotos: {
    /** Keeps the photo, replacing one sent before for the same order. */
    save(input: Omit<ReceiptPhoto, 'id'>): Promise<ReceiptPhoto>;
    findByOrderId(orderId: string): Promise<ReceiptPhoto | null>;
    /** Which of these orders have a photo, without loading the photos. */
    ordersWithPhotos(orderIds: string[]): Promise<Set<string>>;
  };

  /** What Shoppers said after deliveries (Section O). One per order. */
  shopperFeedback: {
    create(input: Omit<ShopperFeedback, 'id'>): Promise<ShopperFeedback>;
    findByOrderId(orderId: string): Promise<ShopperFeedback | null>;
    /** Oldest first, since a moment. */
    listSince(since: Date): Promise<ShopperFeedback[]>;
  };

  /**
   * Shop reviews and review points (ruling 70): one review per order per shop, with the points
   * it earns, pending until the sweep earns or voids them; and each conversion of points into
   * delivery credit. The balance is derived: points earned less points spent.
   */
  shopReviews: {
    create(input: Omit<ShopReview, 'id'>): Promise<ShopReview>;
    findByOrderAndShop(orderId: string, partnerShopId: string): Promise<ShopReview | null>;
    /** Newest first. */
    listForShopper(shopperId: string): Promise<ShopReview[]>;
    /** Every review of a status, oldest first. */
    listByStatus(status: ShopReview['status']): Promise<ShopReview[]>;
    /** Reviews made in a period, from `since` up to but not including `until`, oldest first. */
    listBetween(since: Date, until: Date): Promise<ShopReview[]>;
    update(
      id: string,
      patch: Partial<Pick<ShopReview, 'status' | 'earnedAt'>>,
    ): Promise<ShopReview>;
    spend(input: Omit<ReviewPointsSpend, 'id'>): Promise<ReviewPointsSpend>;
    /** How many points this Shopper has turned into credit so far. */
    spentPoints(shopperId: string): Promise<number>;
  };

  /**
   * Keeping only what the privacy page says we keep, for as long as it says (docs/LEGAL_REVIEW.md).
   * Each returns how many records it changed or removed.
   */
  retention: {
    /**
     * A closed account, once its days to change its mind are over: name, number, addresses,
     * doorstep words, PIN, cards, devices, saved addresses and Sets go; the orders and money
     * records stay, without the address or doorstep words, as the privacy page says.
     */
    eraseShopper(shopperId: string, at: Date): Promise<void>;
    /**
     * A Runner who left, once the same days to change their mind are over (ruling 60): name,
     * number, where they last were, document photos and card details go; pay records, and the
     * record of their checks for two years, stay.
     */
    eraseRunner(runnerId: string, at: Date): Promise<void>;
    /** Records of checks of Runners who left before a moment (two years, as the privacy page says). */
    deleteRunnerChecksLeftBefore(before: Date): Promise<number>;
    /** Problem photos, voice notes and notes, for problems decided before a moment. */
    deleteProblemEvidenceDecidedBefore(before: Date): Promise<number>;
    /** Business analysis records from before a moment. */
    deleteAnalyticsBefore(before: Date): Promise<number>;
    /**
     * Checkout insight rows (checkout_viewed, checkout_paid, checkout_reason) from before a
     * moment: kept 12 months, not the three years of the rest (Anthony, 30 October 2026).
     */
    deleteCheckoutEventsBefore(before: Date): Promise<number>;
    /** Ozi's memory from before a moment: only the rows nobody judged, or every row. */
    deleteExchangesBefore(before: Date, only: 'unrated' | 'all'): Promise<number>;
    /** Sign-in codes made before a moment: the security record of signing in. */
    deleteSignInCodesBefore(before: Date): Promise<number>;
    /** Orders placed before a moment: the address and doorstep words taken off, money kept. */
    anonymiseOrdersBefore(before: Date, at: Date): Promise<number>;
    /** Till receipt photos for orders placed before a moment. */
    deleteReceiptPhotosBefore(before: Date): Promise<number>;
  };
  /**
   * The admin panel's audit log (Section Q): only ever added to. There is deliberately no way
   * here to change or remove an entry, and the database refuses to as well.
   */
  audit: {
    record(input: Omit<AuditEntry, 'id'>): Promise<AuditEntry>;
    /** Newest first. `search` matches who, what, the target, the detail or the address. */
    list(where: {
      since?: Date;
      until?: Date;
      search?: string;
      actorId?: string;
      target?: string;
      limit?: number;
    }): Promise<AuditEntry[]>;
  };

  /**
   * Ozi's desk (ruling 74): what needs the owner, and the calls Ozi placed to him about it.
   */
  ownerDesk: {
    createMatter(
      input: Pick<OwnerMatter, 'kind' | 'subjectId' | 'summary' | 'options' | 'urgent'> &
        Partial<Pick<OwnerMatter, 'emailFrom' | 'emailSubject' | 'alertKind' | 'priority'>>,
    ): Promise<OwnerMatter>;
    findMatter(id: string): Promise<OwnerMatter | null>;
    /** Every matter about this thing, newest first. */
    findMattersFor(kind: OwnerMatter['kind'], subjectId: string): Promise<OwnerMatter[]>;
    /** Open and later ones, oldest first. */
    listUnsettled(): Promise<OwnerMatter[]>;
    /** Decided and handled ones since a moment, newest first. */
    listSettledSince(since: Date): Promise<OwnerMatter[]>;
    updateMatter(id: string, patch: Partial<Omit<OwnerMatter, 'id'>>): Promise<OwnerMatter>;
    createCall(input: Omit<OwnerCall, 'id'>): Promise<OwnerCall>;
    findCall(id: string): Promise<OwnerCall | null>;
    /** The most recent calls, newest first. */
    latestCalls(limit: number): Promise<OwnerCall[]>;
    updateCall(id: string, patch: Partial<Omit<OwnerCall, 'id'>>): Promise<OwnerCall>;
  };

  /** The business mailbox (ruling 76): each email already read, so none is read twice. */
  emails: {
    findByMessageId(messageId: string): Promise<EmailRecord | null>;
    /** Keeps the record; a second record of the same Message-ID returns the first. */
    record(input: Omit<EmailRecord, 'id'>): Promise<EmailRecord>;
  };

  /**
   * Short spoken summaries of emails from every mailbox, for the owner to listen to (ruling 85).
   * Kept `emailDesk.summaryKeepDays`, then swept away.
   */
  emailSummaries: {
    /** Keeps the summary; a second one for the same Message-ID returns the first. */
    save(
      input: Omit<EmailSummary, 'id' | 'createdAt' | 'heard' | 'heardAt'>,
    ): Promise<EmailSummary>;
    findById(id: string): Promise<EmailSummary | null>;
    /** Newest first. `fromName` matches part of the name, any case. */
    list(where: {
      since?: Date;
      heard?: boolean;
      important?: boolean;
      fromName?: string;
      mailbox?: number;
      limit?: number;
    }): Promise<EmailSummary[]>;
    /** Marks these as heard; says how many changed. */
    markHeard(ids: readonly string[], at: Date): Promise<number>;
    deleteBefore(before: Date): Promise<number>;
  };

  /** Staff sign-ins and spells of activity, with a rough place (ruling 85). */
  staffSightings: {
    record(input: Omit<StaffSighting, 'id'>): Promise<StaffSighting>;
    /** The newest sighting of each of these accounts (one each at most). */
    latestForEach(staffIds: readonly string[]): Promise<StaffSighting[]>;
    deleteBefore(before: Date): Promise<number>;
  };

  /** The owner's choices for how Ozi reaches him (ruling 85): one row, or none yet. */
  ownerPreferences: {
    get(): Promise<OwnerPreference | null>;
    save(value: OwnerPreference): Promise<OwnerPreference>;
  };

  /**
   * The company inbox and staff calls (ruling 77): one thread for each account, its messages
   * both ways, the codes that authorise staff to message and call (hashed), and every staff call.
   */
  companyContact: {
    findThread(accountKind: InboxAccountKind, accountId: string): Promise<InboxThread | null>;
    findThreadById(id: string): Promise<InboxThread | null>;
    /** The one thread for this account; a second call returns the first. */
    openThread(accountKind: InboxAccountKind, accountId: string): Promise<InboxThread>;
    /** Newest message first. */
    listThreads(): Promise<InboxThread[]>;
    updateThread(
      id: string,
      patch: Partial<Pick<InboxThread, 'lastMessageAt'>>,
    ): Promise<InboxThread>;
    addMessage(input: Omit<InboxMessage, 'id'>): Promise<InboxMessage>;
    findMessage(id: string): Promise<InboxMessage | null>;
    updateMessage(
      id: string,
      patch: Partial<Omit<InboxMessage, 'id' | 'threadId'>>,
    ): Promise<InboxMessage>;
    /** Oldest first. */
    listMessages(threadId: string): Promise<InboxMessage[]>;
    /** Every message staff wrote, newest first: the messages and calls log. */
    listStaffMessages(limit: number): Promise<InboxMessage[]>;
    /** Removes the account's thread and every message in it, with the account (erasure). */
    deleteThreadFor(accountKind: InboxAccountKind, accountId: string): Promise<number>;
    createCode(input: Omit<StaffCode, 'id'>): Promise<StaffCode>;
    /** Newest first. */
    listCodesFor(staffId: string, kind: StaffCodeKind): Promise<StaffCode[]>;
    updateCode(
      id: string,
      patch: Partial<Pick<StaffCode, 'usedAt' | 'expiresAt'>>,
    ): Promise<StaffCode>;
    createCall(input: Omit<StaffCall, 'id'>): Promise<StaffCall>;
    findCall(id: string): Promise<StaffCall | null>;
    findCallByRoomName(roomName: string): Promise<StaffCall | null>;
    updateCall(id: string, patch: Partial<Omit<StaffCall, 'id'>>): Promise<StaffCall>;
    /** Newest first. */
    listCalls(limit: number): Promise<StaffCall[]>;
    /** The account's calls, newest first. */
    listCallsFor(accountKind: InboxAccountKind, accountId: string): Promise<StaffCall[]>;
    /** Calls started before a moment that still have a recording kept. */
    listRecordingsStartedBefore(before: Date): Promise<StaffCall[]>;
  };

  /** Postcodes turned into places with postcodes.io, kept so each is asked once (30 October 2026). */
  postcodes: {
    find(postcode: string): Promise<PostcodePlace | null>;
    findMany(postcodes: readonly string[]): Promise<PostcodePlace[]>;
    /** Adds the place, or brings the one for the same postcode up to date. */
    save(place: PostcodePlace): Promise<PostcodePlace>;
  };

  /** Areas paused by staff, and when each started (30 October 2026). */
  areas: {
    list(): Promise<AreaRecord[]>;
    find(area: string): Promise<AreaRecord | null>;
    /** Adds the area's record, or changes the one there. */
    save(area: string, patch: Partial<Omit<AreaRecord, 'area'>>): Promise<AreaRecord>;
  };

  /** Shoppers waiting for their area to start, each once per area (30 October 2026). */
  areaWaiting: {
    /** Adds them, or leaves the entry already there as it is. */
    add(
      input: Pick<AreaWaiting, 'area' | 'shopperId' | 'postcode' | 'createdAt'>,
    ): Promise<AreaWaiting>;
    /** Oldest first. */
    list(): Promise<AreaWaiting[]>;
    markTexted(id: string, at: Date): Promise<AreaWaiting>;
  };

  /** What the admin panel looks up across everybody (Section Q). Read only. */
  admin: {
    /** Orders, newest first, made between two moments, optionally of some statuses. */
    listOrders(where: {
      since?: Date;
      until?: Date;
      statuses?: OrderStatus[];
      limit?: number;
    }): Promise<Order[]>;
    /** Shoppers who opened an account between two moments, oldest first. */
    listShoppersCreated(where: { since: Date; until?: Date }): Promise<Shopper[]>;
    /** Shoppers whose name, handle or phone number contains this, at most `limit`. */
    searchShoppers(text: string, limit?: number): Promise<Shopper[]>;
    /** Problems decided between two moments, oldest first. */
    listProblemsDecided(where: { since: Date; until?: Date }): Promise<ProblemReport[]>;
  };

  /** Close any underlying connection. */
  disconnect(): Promise<void>;
}
