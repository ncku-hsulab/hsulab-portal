import type { Draft } from "../components/route-fields";

/** The steps of a new 自架服務, in order: how it is reached comes first, then its name. */
export type StepKey = "connect" | "basics" | "access" | "directory" | "confirm";

export type RouteStep = {
  key: StepKey;
  /** Its name in the step list, the same for both connections. */
  label: string;
  /** The heading over its fields; the label when not given. */
  title?: string;
  info?: string;
};

const later: readonly RouteStep[] = [
  { key: "basics", label: "基本資料" },
  { key: "access", label: "存取保護", info: "誰可以開啟這個網址；之後隨時能改。" },
  { key: "directory", label: "應用目錄" },
  { key: "confirm", label: "確認", info: "建立後網址立即開始運作；10 秒內可以復原。" },
];

/** The steps for a connection: the first one's heading says what it asks for. */
export function routeSteps(machine: boolean): readonly RouteStep[] {
  return [
    machine
      ? {
          key: "connect",
          label: "連線",
          title: "選機器與服務",
          info: "入口經 HsuLab Connect 連到這台機器上的服務。",
        }
      : {
          key: "connect",
          label: "連線",
          title: "服務位址",
          info: "入口直接連到這個位址。",
        },
    ...later,
  ];
}

/** The step whose fields a server refusal is about. */
const stepOf: Record<string, StepKey> = {
  not_ip: "connect",
  blocked_target: "connect",
  network_not_approved: "connect",
  service_not_found: "connect",
  invalid_target: "connect",
  service_not_public: "connect",
  machine_owner_required: "connect",
  member_upstream_refused: "connect",
  host_too_long: "connect",
  invalid_hostname: "basics",
  reserved_hostname: "basics",
  hostname_exists: "basics",
  slug_exists: "basics",
  zone_admin_only: "basics",
  zone_unavailable: "basics",
  roles_required: "access",
  unknown_role: "access",
  infra_needs_sign_in: "access",
  invalid_source_allowlist: "access",
};

/** Where in the flow a refusal is fixed; undefined when no step has its field. */
export function stepOfRefusal(code: string | undefined): number | undefined {
  const key = code !== undefined && Object.hasOwn(stepOf, code) ? stepOf[code] : undefined;
  // The order is the same for both connections.
  return key && routeSteps(true).findIndex((step) => step.key === key);
}

/** Whether the first step holds input: a machine or service picked, or an address typed. */
export function targetTouched({ machine, upstream }: Pick<Draft, "machine" | "upstream">) {
  return Boolean(machine?.machineId || machine?.service || upstream?.host || upstream?.port);
}
