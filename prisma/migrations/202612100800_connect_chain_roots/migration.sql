-- Each user's current chain root, as Connect reports it (round 3), in the signed directory snapshot.
--
-- One row per user. The generation is Connect's per-user counter: it only goes up. A trigger refuses
-- DELETE and TRUNCATE, and an UPDATE that lowers the generation, or that keeps it while changing the
-- root. The bridge refuses a lower generation before it reaches the table.

CREATE TABLE "ConnectChainRoot" (
    "userId" UUID NOT NULL,
    "rootKeyId" VARCHAR(200) NOT NULL,
    "chainGeneration" INTEGER NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConnectChainRoot_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "ConnectChainRoot_chainGeneration_check" CHECK ("chainGeneration" >= 0)
);

CREATE FUNCTION "connect_chain_root_guard"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'ConnectChainRoot is kept (% refused)', TG_OP;
  END IF;
  IF NEW."chainGeneration" < OLD."chainGeneration"
     OR (NEW."chainGeneration" = OLD."chainGeneration" AND NEW."rootKeyId" <> OLD."rootKeyId")
     OR NEW."userId" <> OLD."userId" THEN
    RAISE EXCEPTION 'ConnectChainRoot generation only moves up (% -> %)',
      OLD."chainGeneration", NEW."chainGeneration";
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "connect_chain_root_only_up"
  BEFORE UPDATE OR DELETE ON "ConnectChainRoot"
  FOR EACH ROW EXECUTE FUNCTION "connect_chain_root_guard"();

CREATE TRIGGER "connect_chain_root_no_truncate"
  BEFORE TRUNCATE ON "ConnectChainRoot"
  FOR EACH STATEMENT EXECUTE FUNCTION "connect_chain_root_guard"();

-- The snapshot gains the field: bump the generation so Connect takes the new content (AGENTS: contract change).
UPDATE "ConnectDirectoryState" SET "generation" = "generation" + 1 WHERE "id" = 1;
