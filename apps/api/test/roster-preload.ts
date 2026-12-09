// Loaded before every test process (package.json `test`, and the integration commands in CI). A test
// process has no roster to load, so it runs the rule the release runs before the genesis is set: the
// `admin` role decides. Tests that need a verified or failed roster set it explicitly
// (setAdminRosterState). Production never loads this file.
import { setAdminRosterState } from "../src/lib/admin-roster.ts";

setAdminRosterState({ status: "legacy" });
