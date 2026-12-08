-- Two replicas: each DNS task is claimed by one replica at a time, and the reconcile by one replica.
ALTER TABLE "PersonalPrefixDnsTask" ADD COLUMN "leaseId" UUID,
ADD COLUMN "leaseUntil" TIMESTAMP(3);

CREATE TABLE "JobLease" (
    "name" VARCHAR(80) NOT NULL,
    "holder" UUID NOT NULL,
    "leaseUntil" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobLease_pkey" PRIMARY KEY ("name")
);
