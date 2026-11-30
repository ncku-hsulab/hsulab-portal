-- D12 via P5 `machine.services_changed`: each machine's service set from its newest verified policy.
CREATE TABLE "ConnectMachinePolicy" (
    "machineId" UUID NOT NULL,
    "policyVersion" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConnectMachinePolicy_pkey" PRIMARY KEY ("machineId")
);

CREATE TABLE "ConnectMachineService" (
    "machineId" UUID NOT NULL,
    "service" VARCHAR(40) NOT NULL,
    "publicRoute" BOOLEAN NOT NULL,

    CONSTRAINT "ConnectMachineService_pkey" PRIMARY KEY ("machineId","service")
);

ALTER TABLE "ConnectMachineService" ADD CONSTRAINT "ConnectMachineService_machineId_fkey" FOREIGN KEY ("machineId") REFERENCES "ConnectMachinePolicy"("machineId") ON DELETE CASCADE ON UPDATE CASCADE;
