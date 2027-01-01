-- Customer referral earnings (Anthony, 1 January 2027, ruling 108). New tables and one new
-- optional column: nothing already kept is changed.

-- AlterTable
ALTER TABLE "Referral" ADD COLUMN "earningsNoticeAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ReferralEarning" (
    "id" TEXT NOT NULL,
    "referrerKind" TEXT NOT NULL,
    "referrerId" TEXT NOT NULL,
    "friendId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "amountPence" INTEGER NOT NULL,
    "fullPence" INTEGER NOT NULL,
    "availableAt" TIMESTAMP(3),
    "disputedAt" TIMESTAMP(3),
    "reference" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReferralEarning_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReferralPayment" (
    "id" TEXT NOT NULL,
    "referrerKind" TEXT NOT NULL,
    "referrerId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "amountPence" INTEGER NOT NULL,
    "feePence" INTEGER NOT NULL DEFAULT 0,
    "method" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'waiting_approval',
    "createdAt" TIMESTAMP(3) NOT NULL,
    "decidedAt" TIMESTAMP(3),
    "decidedBy" TEXT,
    "paidAt" TIMESTAMP(3),
    "paidBy" TEXT,

    CONSTRAINT "ReferralPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReferralPayDetails" (
    "id" TEXT NOT NULL,
    "accountKind" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "sealed" TEXT,
    "masked" TEXT,
    "termsVersion" TEXT NOT NULL,
    "termsAgreedAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReferralPayDetails_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReferralEarning_reference_key" ON "ReferralEarning"("reference");

-- CreateIndex
CREATE INDEX "ReferralEarning_referrerKind_referrerId_idx" ON "ReferralEarning"("referrerKind", "referrerId");

-- CreateIndex
CREATE INDEX "ReferralEarning_orderId_idx" ON "ReferralEarning"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralPayment_referrerKind_referrerId_month_key" ON "ReferralPayment"("referrerKind", "referrerId", "month");

-- CreateIndex
CREATE INDEX "ReferralPayment_status_idx" ON "ReferralPayment"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralPayDetails_accountKind_accountId_key" ON "ReferralPayDetails"("accountKind", "accountId");
