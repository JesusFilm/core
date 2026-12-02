-- CreateTable
CREATE TABLE "AuthEnvironment" (
    "id" TEXT NOT NULL,
    "binding" TEXT NOT NULL,

    CONSTRAINT "AuthEnvironment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OAuthArtifact" (
    "model" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "grantId" TEXT,
    "userCode" TEXT,
    "uid" TEXT,
    "expiresAt" TIMESTAMP(3),
    "consumedAt" TIMESTAMP(3),

    CONSTRAINT "OAuthArtifact_pkey" PRIMARY KEY ("model","id")
);

-- CreateTable
CREATE TABLE "UserAIAgent" (
    "profileId" TEXT,
    "id" TEXT NOT NULL,
    "grantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "journeyIds" TEXT[],
    "policy" TEXT NOT NULL DEFAULT 'fixed-journeys',
    "policyVersion" INTEGER NOT NULL DEFAULT 1,
    "version" INTEGER NOT NULL DEFAULT 1,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "historyGeneration" INTEGER NOT NULL DEFAULT 0,
    "approvedAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "firebaseAuthTime" INTEGER NOT NULL,
    "firebaseCreatedAt" TEXT NOT NULL,
    "credentialsPending" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "UserAIAgent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConsentReview" (
    "interactionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "csrfHash" TEXT NOT NULL,
    "reviewHash" TEXT,
    "mode" TEXT,
    "duration" TEXT,
    "journeyIds" TEXT[],
    "policy" TEXT NOT NULL DEFAULT 'fixed-journeys',
    "policyVersion" INTEGER NOT NULL DEFAULT 1,
    "approvedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "generation" INTEGER NOT NULL DEFAULT 0,
    "connectionId" TEXT,
    "connectionVersion" INTEGER,

    CONSTRAINT "ConsentReview_pkey" PRIMARY KEY ("interactionId")
);

-- CreateTable
CREATE TABLE "AgentRenewalReview" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "connectionVersion" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "sessionHash" TEXT NOT NULL,
    "duration" TEXT NOT NULL,
    "previewExpiresAt" TIMESTAMP(3) NOT NULL,
    "validUntil" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),

    CONSTRAINT "AgentRenewalReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthorizationGate" (
    "id" TEXT NOT NULL,
    "generation" INTEGER NOT NULL DEFAULT 0,
    "open" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "AuthorizationGate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SecurityAudit" (
    "id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT,
    "clientId" TEXT,
    "journeyIds" TEXT[],

    CONSTRAINT "SecurityAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReadPermit" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "grantVersion" INTEGER NOT NULL,
    "requestId" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "executor" TEXT NOT NULL,
    "executorId" TEXT NOT NULL,
    "journeyIds" TEXT[],
    "gates" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'prepared',
    "preparedAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "settledAt" TIMESTAMP(3),
    "outputHash" TEXT,

    CONSTRAINT "ReadPermit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentAccessReview" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "connectionVersion" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "sessionHash" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "journeyIds" TEXT[],
    "validUntil" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),

    CONSTRAINT "AgentAccessReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConnectionChange" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "expectedVersion" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "journeyIds" TEXT[],
    "gateGeneration" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "requestedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ConnectionChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConnectionHistoryPurge" (
    "connectionId" TEXT NOT NULL,
    "changeId" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ConnectionHistoryPurge_pkey" PRIMARY KEY ("connectionId")
);

-- CreateTable
CREATE TABLE "ReadExecutor" (
    "id" TEXT NOT NULL,
    "executor" TEXT NOT NULL,
    "fencedAt" TIMESTAMP(3),

    CONSTRAINT "ReadExecutor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PermissionChange" (
    "id" TEXT NOT NULL,
    "owner" TEXT NOT NULL,
    "intentHash" TEXT NOT NULL,
    "gateIds" TEXT[],
    "gates" JSONB NOT NULL,
    "gateCount" INTEGER,
    "gateIdsHash" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "outcome" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "PermissionChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RetiredAccount" (
    "userId" TEXT NOT NULL,
    "retiredAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RetiredAccount_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE INDEX "OAuthArtifact_grantId_idx" ON "OAuthArtifact"("grantId");

-- CreateIndex
CREATE INDEX "OAuthArtifact_model_userCode_idx" ON "OAuthArtifact"("model", "userCode");

-- CreateIndex
CREATE INDEX "OAuthArtifact_model_uid_idx" ON "OAuthArtifact"("model", "uid");

-- CreateIndex
CREATE INDEX "OAuthArtifact_expiresAt_idx" ON "OAuthArtifact"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "UserAIAgent_grantId_key" ON "UserAIAgent"("grantId");

-- CreateIndex
CREATE INDEX "UserAIAgent_profileId_idx" ON "UserAIAgent"("profileId");

-- CreateIndex
CREATE INDEX "UserAIAgent_userId_clientId_idx" ON "UserAIAgent"("userId", "clientId");

-- CreateIndex
CREATE INDEX "UserAIAgent_expiresAt_idx" ON "UserAIAgent"("expiresAt");

-- CreateIndex
CREATE INDEX "AgentRenewalReview_validUntil_idx" ON "AgentRenewalReview"("validUntil");

-- CreateIndex
CREATE INDEX "SecurityAudit_expiresAt_idx" ON "SecurityAudit"("expiresAt");

-- CreateIndex
CREATE INDEX "ReadPermit_connectionId_status_idx" ON "ReadPermit"("connectionId", "status");

-- CreateIndex
CREATE INDEX "ReadPermit_requestId_stage_idx" ON "ReadPermit"("requestId", "stage");

-- CreateIndex
CREATE INDEX "ReadPermit_status_settledAt_idx" ON "ReadPermit"("status", "settledAt");

-- CreateIndex
CREATE INDEX "ReadPermit_status_preparedAt_idx" ON "ReadPermit"("status", "preparedAt");

-- CreateIndex
CREATE INDEX "AgentAccessReview_validUntil_idx" ON "AgentAccessReview"("validUntil");

-- CreateIndex
CREATE INDEX "ConnectionChange_status_idx" ON "ConnectionChange"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ConnectionChange_connectionId_expectedVersion_key" ON "ConnectionChange"("connectionId", "expectedVersion");

-- CreateIndex
CREATE UNIQUE INDEX "ConnectionHistoryPurge_changeId_key" ON "ConnectionHistoryPurge"("changeId");

-- CreateIndex
CREATE INDEX "PermissionChange_status_idx" ON "PermissionChange"("status");

-- AddForeignKey
ALTER TABLE "UserAIAgent" ADD CONSTRAINT "UserAIAgent_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
