-- HsuLab Connect directory (P1): users[].hasPasskey. Registering or removing a passkey bumps the
-- stream generation. Portal has no disabled passkey state (removal deletes the row), and a
-- deleted account already bumps through the User trigger. Additive.
CREATE TRIGGER "connect_directory_passkey" AFTER INSERT OR DELETE OR UPDATE OF "userId" ON "PasskeyCredential"
  FOR EACH STATEMENT EXECUTE FUNCTION "connect_directory_bump"();
