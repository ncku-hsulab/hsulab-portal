import type { Machine, MachineDetail, ServiceView } from "../api/types";
import { sshRule, type NetworkSnapshot } from "../network/model";
import { effectivePolicy } from "../machines/reductions";
import { myRules, sharedMachines, type PortRule } from "../machines/shared-access";
import { terminalAllowed } from "../machines/terminal-access";
import {
  portName,
  portNumber,
  portText,
  serviceType,
  typeOf,
  type ServiceKey,
  type ServiceType,
} from "./types";

/*
 * What I can use, one entry per service: on my own machines and on those shared with me. A port is
 * open when a Mesh rule for me says so (the network lists them), or when it is my own web page with a
 * public URL; its name comes from the service the machine declared, else from its number. Pure: the 服務 list, a machine's page and the map read it.
 */

export type UsableService = {
  /** Unique on its machine: the declared name, else the ports. */
  key: string;
  type: ServiceType;
  name: string;
  /** The machine lists it, so it has a page there. */
  declared: boolean;
  /** Null for a range or every port. */
  port: number | null;
  /** 「TCP 445」. */
  ports: string;
  /** Its public URL, when a route has one. */
  url?: string;
  /** Through which shares: 「角色 · 成員」. */
  sources: string[];
  /** SSH: through the web terminal, or from another computer of mine. */
  login?: "terminal" | "computer";
  /** SSH is shared with me, but nothing lets me log in. */
  closed?: boolean;
};

export type UsableMachine = {
  id: string;
  name: string;
  kind: Machine["kind"];
  /** 「實驗室」, the owner's name, or 「你」. */
  owner: string;
  mine: boolean;
  online: boolean;
  lastSeen: number;
  /** The Mesh address; null while nothing can connect. */
  address: string | null;
  /** Its page opens for me; otherwise only its ports are known. */
  canOpen: boolean;
  os: string | null;
  machine?: Machine;
  detail?: MachineDetail;
  services: UsableService[];
  /** My computers that reach it. */
  from: string[];
};

const inRange = (rule: PortRule, proto: "TCP" | "UDP", port: number) =>
  rule.ports === "all" ||
  rule.ports.some((r) => r.proto === proto && r.from <= port && r.to >= port);

/** A service the machine declares, as a row or a page shows it. */
export const declaredService = (service: ServiceView, sources: string[] = []): UsableService => ({
  key: service.name,
  type: typeOf(service),
  name: service.name,
  declared: true,
  port: service.port,
  ports: `${service.protocol === "UDP" ? "UDP" : "TCP"} ${service.port}`,
  url: service.routes[0] && `https://${service.routes[0].host}`,
  sources,
});

const holdsAccount = (detail: MachineDetail | undefined) =>
  Boolean(
    detail && effectivePolicy(detail).sshEnabled && (detail.sshLogin?.accounts.length ?? 0) > 0,
  );
/** Whether a rule names accounts for port 22, as the network says. */
const opensSsh = (rule: PortRule) => sshRule(rule) === "open";

/**
 * How I log in with SSH, or null. The web terminal needs the machine's own entrance for it and an
 * account of mine; without the machine's page, that the rule names one is all there is to go by. A
 * computer logs in only to its owner's machine, through 我的其他機器 (hsulabd mesh/ssh_owner.go):
 * a rule for a person or a role that names accounts opens the terminal, never port 22 itself.
 */
function loginOf({
  id,
  rules,
  detail,
  network,
}: {
  id: string;
  rules: readonly PortRule[];
  detail: MachineDetail | undefined;
  network: NetworkSnapshot;
}): "terminal" | "computer" | null {
  const account = detail ? holdsAccount(detail) : rules.some((r) => !r.owner && opensSsh(r));
  if (account && terminalAllowed({ id, sshLogin: null }, null, network) !== false)
    return "terminal";
  const effective = detail && effectivePolicy(detail);
  const off = effective && !(effective.sshEnabled && effective.portalCert);
  return !off && rules.some((r) => r.owner && r.from.length > 0 && opensSsh(r)) ? "computer" : null;
}

/** The services of one machine that these rules open for me. */
export function servicesFor({
  id,
  rules,
  detail,
  network,
  mine,
}: {
  id: string;
  rules: readonly PortRule[];
  detail: MachineDetail | undefined;
  network: NetworkSnapshot;
  mine: boolean;
}): UsableService[] {
  const found: UsableService[] = [];
  const through = (proto: "TCP" | "UDP", port: number) => [
    ...new Set(rules.filter((rule) => inRange(rule, proto, port)).map((rule) => rule.source)),
  ];
  const effective = detail && effectivePolicy(detail);
  const login = loginOf({ id, rules, detail, network });
  // Shared as a login, but nothing lets me in: still said, never left out.
  if (login || (!mine && (holdsAccount(detail) || rules.some(opensSsh))))
    found.push({
      key: "ssh",
      type: serviceType("ssh"),
      name: "SSH",
      declared: false,
      port: 22,
      ports: "TCP 22",
      sources: [...new Set(rules.filter(opensSsh).map((rule) => rule.source))],
      ...(login ? { login } : { closed: true }),
    });
  const declared = (effective?.services ?? []).filter((service) => service.port !== 22);
  const named = new Set<string>();
  for (const service of declared) {
    const proto = service.protocol === "UDP" ? "UDP" : "TCP";
    const sources = through(proto, service.port);
    const item = declaredService(service, sources);
    // My own web page with a public URL opens without any share.
    if (!sources.length && !(mine && item.url && item.type.open === "url")) continue;
    named.add(`${proto}/${service.port}`);
    found.push(item);
  }
  const seen = new Set<string>();
  for (const range of rules.flatMap((rule) => (rule.ports === "all" ? [] : rule.ports))) {
    const ports = portNumber(range);
    const single = range.from === range.to;
    if (seen.has(ports) || (single && named.has(`${range.proto}/${range.from}`))) continue;
    seen.add(ports);
    const type = single
      ? typeOf({ protocol: range.proto, port: range.from })
      : serviceType("other");
    if (type.key === "ssh" && found.some((item) => item.key === "ssh")) continue;
    found.push({
      key: ports.toLowerCase().replace(" ", "-"),
      type,
      name: portName(range),
      declared: false,
      port: single ? range.from : null,
      ports,
      sources: [
        ...new Set(
          rules
            .filter(
              (rule) =>
                rule.ports === "all" ||
                rule.ports.some(
                  (r) => r.proto === range.proto && r.from <= range.from && r.to >= range.to,
                ),
            )
            .map((rule) => rule.source),
        ),
      ],
      ...(type.key === "ssh" && { closed: true }),
    });
  }
  // On my own machine every port is mine anyway: only what it declares is worth a row.
  const all = rules.filter((rule) => rule.ports === "all");
  if (all.length && !mine)
    found.push({
      key: "all",
      type: serviceType("other"),
      name: "全部連接埠",
      declared: false,
      port: null,
      ports: portText("all"),
      sources: [...new Set(all.map((rule) => rule.source))],
    });
  return found;
}

/** The machines of the list whose page is worth reading for its services and logins. */
export function machinesToRead(machines: readonly Machine[], network: NetworkSnapshot): Machine[] {
  const shared = new Set(sharedMachines(machines, myRules(network, machines)).map((m) => m.id));
  const open = new Set(network.nodes.filter((node) => node.canOpen).map((node) => node.id));
  return machines.filter(
    (machine) => machine.mine || (shared.has(machine.id) && open.has(machine.id)),
  );
}

/**
 * The list with the network's own word on who is online. Connect lists a lab machine that is not
 * shared with me as offline, whatever it is (machineJSON).
 */
export function withPresence(machines: readonly Machine[], network: NetworkSnapshot): Machine[] {
  const online = new Map(network.nodes.map((node) => [node.id, node.online]));
  return machines.map((machine) => ({
    ...machine,
    online: online.get(machine.id) ?? machine.online,
  }));
}

/**
 * Whether 服務 and 網路 show their content: from the first complete answer on, for good. A machine
 * shared a moment ago is there by its ports until its page is read; nothing open is taken away.
 */
export const staysShown = (shown: boolean, loaded: boolean, pending: boolean) =>
  loaded && (shown || !pending);

/** Every machine I can use in some way, my own first. A machine without services is in it too. */
export function usableMachines(
  listed: readonly Machine[],
  network: NetworkSnapshot,
  details: ReadonlyMap<string, MachineDetail>,
): UsableMachine[] {
  const machines = withPresence(listed, network);
  const rules = myRules(network, machines);
  const nodes = new Map(network.nodes.map((node) => [node.id, node]));
  const of = (id: string, mine: boolean) => {
    const share = rules.get(id);
    const detail = details.get(id);
    return {
      detail,
      address: nodes.get(id)?.address ?? null,
      services: servicesFor({ id, rules: share?.rules ?? [], detail, network, mine }),
      from: [
        ...new Set(
          (share?.rules ?? []).filter((rule) => rule.ports.length).flatMap((rule) => rule.from),
        ),
      ],
    };
  };
  const byName = (a: UsableMachine, b: UsableMachine) => a.name.localeCompare(b.name);
  const mine = machines
    .filter((machine) => machine.mine)
    .map((machine) => ({
      id: machine.id,
      name: machine.name,
      kind: machine.kind,
      owner: machine.kind === "LAB" ? "實驗室" : "你",
      mine: true,
      online: machine.online,
      lastSeen: Date.parse(machine.lastOnlineAt ?? "") || 0,
      canOpen: true,
      os: machine.os,
      machine,
      ...of(machine.id, true),
    }));
  const shared = sharedMachines(machines, rules).map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    owner: row.kind === "LAB" ? "實驗室" : row.owner,
    mine: false,
    online: row.online,
    lastSeen: row.lastSeen,
    canOpen: row.canOpen,
    os: row.os,
    machine: row.machine,
    ...of(row.id, false),
  }));
  return [...mine.sort(byName), ...shared.sort(byName)];
}

export type ServiceQuery = {
  q: string;
  scope: "all" | "mine" | "shared";
  type: "all" | ServiceKey;
  state: "all" | "online" | "offline";
  kind: "all" | "PERSONAL" | "LAB";
  sort: "name" | "state" | "seen";
};
export const serviceQueryDefaults: ServiceQuery = {
  q: "",
  scope: "all",
  type: "all",
  state: "all",
  kind: "all",
  sort: "name",
};

/**
 * The machines a toolbar state shows, each with the services that match. A word matches the
 * machine (then all of it stays) or one of its services: name, type, port or share.
 */
export function filterUsable(
  machines: readonly UsableMachine[],
  query: ServiceQuery,
): UsableMachine[] {
  const words = query.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const has = (word: string, parts: (string | null | undefined)[]) =>
    parts.some((part) => part?.toLowerCase().includes(word));
  return machines
    .flatMap((machine): UsableMachine[] => {
      if (query.scope === "shared" && machine.mine) return [];
      if (query.scope === "mine" && !machine.mine) return [];
      if (query.kind !== "all" && machine.kind !== query.kind) return [];
      if (query.state !== "all" && machine.online !== (query.state === "online")) return [];
      const about = [machine.name, machine.owner, machine.address, machine.machine?.hostname];
      const left = words.filter((word) => !has(word, about));
      const services = machine.services.filter(
        (service) =>
          (query.type === "all" || service.type.key === query.type) &&
          left.every((word) =>
            has(word, [
              service.name,
              service.type.label,
              service.type.key,
              service.ports,
              ...service.sources,
            ]),
          ),
      );
      if (!services.length && (left.length || query.type !== "all")) return [];
      return [{ ...machine, services }];
    })
    .sort(
      (a, b) =>
        (query.sort !== "name" && Number(b.online) - Number(a.online)) ||
        (query.sort === "seen" && !a.online && b.lastSeen - a.lastSeen) ||
        Number(b.mine) - Number(a.mine) ||
        a.name.localeCompare(b.name),
    );
}

/** What a machine gives, for its row and its label on the map: 「SMB」, 「網頁」, 「TCP 9000」. */
export const serviceLabels = (services: readonly UsableService[]) => [
  ...new Set(
    services
      .filter((service) => !service.closed)
      .map((service) => (service.type.key === "other" ? service.name : service.type.short)),
  ),
];
