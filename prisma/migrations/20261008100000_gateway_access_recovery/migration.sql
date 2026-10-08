-- MFA recovery state also decides gateway access (see 20261008090000_mfa_recovery).
CREATE TRIGGER "gateway_auth_user_recovery" AFTER UPDATE OF "mfaRecoveryRequired" ON "User"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_session_recovery" AFTER UPDATE OF "recoveryOnly" ON "Session"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
