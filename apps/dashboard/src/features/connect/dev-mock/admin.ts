/**
 * DEV ONLY. The console's detail reads for the mock Portal (server.ts): a member, a mailbox,
 * an app, a route, a token, a NAS account, a service. Each domain file returns `undefined` for a
 * path it does not answer, and the Portal handler falls through to its own reads.
 */
import { adminAppsMock } from "./admin-apps";
import { adminGuestsMock } from "./admin-guests";
import { adminRolesMock } from "./admin-roles";
import { adminRoutesMock } from "./admin-routes";
import type { MockContext, MockReply, MockRequest } from "./admin-shared";
import { adminUsersMock } from "./admin-users";

const handlers = [adminUsersMock, adminAppsMock, adminGuestsMock, adminRoutesMock, adminRolesMock];

export async function adminMock(request: MockRequest, context: MockContext): Promise<MockReply> {
  for (const handle of handlers) {
    const reply = await handle(request, context);
    if (reply) return reply;
  }
  return undefined;
}
