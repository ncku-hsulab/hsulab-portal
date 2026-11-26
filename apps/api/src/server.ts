import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { readConfig } from "./lib/config.ts";
import { createDb } from "./lib/db.ts";
import { createMailer } from "./lib/mail.ts";
import { createOidcServer } from "./idp/oidc.ts";
import { createSamlServer } from "./idp/saml.ts";
import { startIconCleanup } from "./features/application-icons/storage.ts";
import { startNasSync } from "./features/nas/sync.ts";
import { startRetention } from "./features/retention/retention.ts";

const config = readConfig();
const db = createDb(config.DATABASE_URL);
const app = createApp({ db, config, mailer: createMailer(config) });
startIconCleanup(db, config);
startNasSync(db, config);
startRetention(db);
serve({ fetch: app.fetch, port: config.PORT, hostname: config.HOST }, (info) => {
  process.stdout.write(`Portal API listening on http://${config.HOST}:${info.port}\n`);
});
if (config.OIDC_ISSUER) {
  createOidcServer(config, db).listen(config.OIDC_PORT, config.HOST, () => {
    process.stdout.write(`OIDC provider listening on ${config.HOST}:${config.OIDC_PORT}\n`);
  });
}
if (config.SAML_ISSUER || config.OIDC_ISSUER) {
  createSamlServer({ ...config, SAML_ISSUER: config.SAML_ISSUER ?? config.OIDC_ISSUER }, db).listen(
    config.SAML_PORT,
    config.HOST,
    () => {
      process.stdout.write(`SAML IdP listening on ${config.HOST}:${config.SAML_PORT}\n`);
    },
  );
}
