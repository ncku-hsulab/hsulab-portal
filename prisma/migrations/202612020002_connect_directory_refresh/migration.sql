-- The P1 snapshot gained users[].passkeyKeyIds in v0.1.74, but nothing in the directory changed,
-- so its generation stayed put and Connect kept the older snapshot without the field: every
-- passkey chain root was refused as passkey_not_registered (2026-12-02). One bump makes Connect
-- fetch the current snapshot. A future change to the snapshot's shape ships with the same bump.
UPDATE "ConnectDirectoryState" SET "generation" = "generation" + 1 WHERE "id" = 1;
