-- CreateTable
CREATE TABLE "ApplicationLink" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "label" VARCHAR(40) NOT NULL,
    "url" VARCHAR(2048) NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApplicationLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApplicationLinkRole" (
    "linkId" UUID NOT NULL,
    "roleId" UUID NOT NULL,

    CONSTRAINT "ApplicationLinkRole_pkey" PRIMARY KEY ("linkId","roleId")
);

-- CreateIndex
CREATE INDEX "ApplicationLink_applicationId_position_idx" ON "ApplicationLink"("applicationId", "position");

-- AddForeignKey
ALTER TABLE "ApplicationLink" ADD CONSTRAINT "ApplicationLink_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationLinkRole" ADD CONSTRAINT "ApplicationLinkRole_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "ApplicationLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApplicationLinkRole" ADD CONSTRAINT "ApplicationLinkRole_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;
