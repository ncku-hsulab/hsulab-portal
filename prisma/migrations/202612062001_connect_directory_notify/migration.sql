-- Connect's directory (P1) rides the gateway channel: every bump of its generation goes through
-- this row, so each replica's P1 long polls wake and its cached generation is dropped at commit,
-- instead of every waiting poll reading the row every 200 ms.
CREATE TRIGGER "gateway_notify_connect_directory" AFTER UPDATE OF "generation" ON "ConnectDirectoryState"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_notify"('connect-directory');
