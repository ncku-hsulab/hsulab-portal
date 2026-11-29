-- HsuLab Connect directory stream: each STREAM key carries the endorsement its predecessor
-- signed at rotation, so daemons that pinned an older key can follow the chain. Additive.
ALTER TABLE "ConnectSigningKey" ADD COLUMN "prevKid" VARCHAR(80),
ADD COLUMN "endorsement" TEXT;
