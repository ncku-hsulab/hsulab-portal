import { useResource } from "@/hooks/use-resource";
import { roleChoices } from "@/lib/roles";
import { adminRosterKey, loadAdminRoster } from "./client";

/** Once the signed roster exists, administrators are named on 管理員, never by a role checkbox. */
export const ROSTER_ADMIN_FOOTNOTE = "管理員由「管理員」頁面指定，這裡不能勾選。";

/**
 * The role checkboxes a person can be given. `admin` is offered only before the roster exists
 * (and then only once it is known that there is no roster yet), and `rosterOwns` says the roster
 * now decides it, so the form can say where it is decided.
 */
export function useRoleChoices() {
  const [roster] = useResource(loadAdminRoster, adminRosterKey, true, true);
  const ready = roster.status === "ready";
  const rosterOwns = ready && roster.value.genesis;
  const choices =
    ready && !rosterOwns ? roleChoices : roleChoices.filter((role) => role.key !== "admin");
  return { choices, rosterOwns };
}
