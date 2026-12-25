import { createRoute, z } from "@hono/zod-openapi";
import type { RouteContext } from "../../http/context.ts";
import type { ChangeSource } from "../../lib/change-listener.ts";
import { registerBridgeAdminRoutes } from "./admin-routes.ts";
import { registerRevocationsBridgeRoute } from "./revocations.ts";
import { registerChainRootsBridgeRoute } from "./chain-roots.ts";
import { registerMeshSignerRoute } from "./mesh-signer.ts";
import { bridgeDeps, bridgeErrorSchema } from "./context.ts";
import { registerLeaseRoute } from "./leases.ts";
import { createRouteChanges } from "../app-routes/route-changes.ts";
import { registerMachineChangesRoute } from "./machine-changes.ts";
import { machineRouteChanges, registerMachineEventRoute } from "./machine-events.ts";
import { registerNotifyRoute } from "./notify.ts";
import { registerStreamRoutes } from "./stream-routes.ts";
import { CONNECT_KEYS_PATH, registerConnectKeySet, registerConnectTokenRoutes } from "./token.ts";
import { registerTrustAnchorRoutes } from "./trust-anchors.ts";

/** The paths connect-api calls with its bridge credential; larger bodies are allowed here. */
export const BRIDGE_PATH = /^\/api\/v1\/connect-bridge\//;
/**
 * The largest body is a set of revocations, about 1.5 KB for each link of their chains. Connect puts at most
 * 1 MiB of envelopes in one body and sends a larger envelope alone (`maxRevocationsBody` in its portalsync).
 * Connect v0.1.32 sends the full set in one body: 80 revocations with 50 links fit.
 */
export const BRIDGE_BODY_LIMIT = 6 * 1024 * 1024;

/**
 * Portal's side of HsuLab Connect (docs/CONNECT-BRIDGE.md): P1–P5 and P8 for connect-api, P6/P7 for
 * people and Connect's verifier, and the credential admin API. Registered whatever the
 * configuration (so the contract is always documented); without CONNECT_SEALING_KEY the
 * endpoints answer 503 and nothing else in Portal changes.
 */
/** `changes`: the gateway channel, which also carries the directory generation (P1). */
export function registerConnectBridge(context: RouteContext, changes?: ChangeSource): void {
  const { app, db, config } = context;
  const deps = bridgeDeps(db, config, changes);
  app.openAPIRegistry.registerComponent("securitySchemes", "connectBridge", {
    type: "http",
    scheme: "bearer",
    description:
      "A BridgeCredential (`hcb_…`), held only by connect-api. Accepted by the connect-bridge endpoints and nowhere else.",
  });
  registerBridgeAdminRoutes(context);
  registerConnectTokenRoutes(context, deps);
  registerTrustAnchorRoutes(context);
  registerStreamRoutes(app, deps);
  registerNotifyRoute(app, deps);
  registerLeaseRoute(app, deps);
  registerMachineEventRoute(app, deps, machineRouteChanges(createRouteChanges(db, config)));
  registerMachineChangesRoute(app, deps);
  registerRevocationsBridgeRoute(app, deps);
  registerChainRootsBridgeRoute(app, deps);
  registerMeshSignerRoute(app, deps);
  app.openAPIRegistry.registerPath(
    createRoute({
      method: "get",
      path: CONNECT_KEYS_PATH,
      tags: ["connect-bridge"],
      description:
        "P7. Public ES256 keys (JWK set) for HsuLab Connect access tokens. Cacheable for an hour; refetch on an unknown `kid`.",
      responses: {
        200: {
          description: "Key set",
          content: {
            "application/jwk-set+json": {
              schema: z.object({ keys: z.array(z.record(z.string(), z.string())) }),
            },
          },
        },
        503: {
          description: "Bridge not configured",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
      },
    }),
  );
  registerConnectKeySet(app, deps);
}
