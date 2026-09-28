-- CreateTable
CREATE TABLE "SamlRequest" (
    "requestId" TEXT NOT NULL,
    "spSlug" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "requestQuery" TEXT NOT NULL,
    "relayState" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SamlRequest_pkey" PRIMARY KEY ("requestId")
);

-- CreateTable
CREATE TABLE "GatewayCode" (
    "codeHash" TEXT NOT NULL,
    "stateHash" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "appId" UUID NOT NULL,
    "returnUrl" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatewayCode_pkey" PRIMARY KEY ("codeHash")
);

-- CreateIndex
CREATE INDEX "SamlRequest_expiresAt_idx" ON "SamlRequest"("expiresAt");

-- CreateIndex
CREATE INDEX "GatewayCode_expiresAt_idx" ON "GatewayCode"("expiresAt");

-- AddForeignKey
ALTER TABLE "GatewayCode" ADD CONSTRAINT "GatewayCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayCode" ADD CONSTRAINT "GatewayCode_appId_fkey" FOREIGN KEY ("appId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;
