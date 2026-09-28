import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { readConfig } from "./lib/config.ts";
import { createDb } from "./lib/db.ts";
import { createMailer } from "./lib/mail.ts";
import { createOidcServer } from "./idp/oidc.ts";
import { createSamlServer } from "./idp/saml.ts";

const config = readConfig();
const db = createDb(config.DATABASE_URL);
const app = createApp({ db, config, mailer: createMailer(config) });
serve({ fetch: app.fetch, port: config.PORT, hostname: "127.0.0.1" }, (info) => {
  process.stdout.write(`Portal API listening on http://127.0.0.1:${info.port}\n`);
});
if (config.OIDC_ISSUER) {
  createOidcServer(config, db).listen(config.OIDC_PORT, "127.0.0.1", () => {
    process.stdout.write(`OIDC provider listening on 127.0.0.1:${config.OIDC_PORT}\n`);
  });
}
if (config.SAML_ISSUER) {
  createSamlServer(config, db).listen(config.SAML_PORT, "127.0.0.1", () => {
    process.stdout.write(`SAML IdP listening on 127.0.0.1:${config.SAML_PORT}\n`);
  });
}
