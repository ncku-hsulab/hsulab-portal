-- D6: whether HsuLab Connect has reported a signing chain for the person (set by P3
-- connect.chain_created, cleared by connect.chain_reset). Additive.
ALTER TABLE "User" ADD COLUMN "connectChainCreatedAt" TIMESTAMP(3);
