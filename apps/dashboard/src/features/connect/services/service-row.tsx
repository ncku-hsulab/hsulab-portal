import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AppLaunchLink } from "@/components/app-launch-link";
import { openTerminal } from "@/features/terminal/launch";
import { NavigationRow, RowButton } from "@ncku-hsulab/ui/list";
import type { ConnectNav } from "../connect-page";
import { meshAddress } from "../lib/format";
import type { ConnectView } from "../views";
import { copyAddress, deviceOf, serviceAddress } from "./types";
import type { UsableMachine, UsableService } from "./usable";

export const thisDevice = () =>
  typeof navigator === "undefined"
    ? "other"
    : deviceOf(navigator.userAgent, navigator.maxTouchPoints);

/** Names resolve on macOS and Linux; Windows connects by address. */
const hostOf = (machine: Pick<UsableMachine, "name" | "address">, device = thisDevice()) =>
  device === "windows" && machine.address ? machine.address : meshAddress(machine.name);

/** The one thing to do with a service here: a session, a link this computer opens, or its address. */
export function serviceAction(
  machine: Pick<UsableMachine, "name" | "address">,
  service: UsableService,
  device = thisDevice(),
): { kind: "terminal" } | { kind: "open"; href: string } | { kind: "copy"; value: string } | null {
  if (service.closed) return null;
  const { type, port, url } = service;
  if (service.login === "terminal") return { kind: "terminal" };
  if (type.open === "url" && url) return { kind: "open", href: url };
  const host = hostOf(machine, device);
  if (type.open === "link" && device === "mac")
    return { kind: "open", href: `${type.scheme}://${serviceAddress(type, host, port)}` };
  return { kind: "copy", value: copyAddress(type, host, port) };
}

const words = { terminal: "終端機", open: "開啟", copy: "複製" } as const;

/** 「開啟」, 「終端機」 or 「複製」, at the end of a service's row. */
export function ServiceAction({
  machine,
  service,
}: {
  machine: UsableMachine;
  service: UsableService;
}) {
  const action = serviceAction(machine, service);
  const name = `${machine.name} 的 ${service.name}`;
  if (!action) return null;
  if (action.kind === "copy") return <CopyAction value={action.value} name={name} />;
  if (action.kind === "terminal")
    return (
      <RowButton
        label={`開啟 ${machine.name} 的終端機`}
        disabled={!machine.online}
        onClick={() => openTerminal(machine.name, window.location.pathname)}
      >
        終端機
      </RowButton>
    );
  const look =
    "-mr-2 inline-flex min-h-10 shrink-0 items-center rounded-full px-2.5 text-[15px] text-link transition-colors hover:bg-muted focus-inset focus-visible:bg-muted";
  if (!machine.online)
    return (
      <RowButton disabled label={`開啟 ${name}`} onClick={() => undefined}>
        開啟
      </RowButton>
    );
  // A public URL is an app of its own; smb:// is handed to this computer's file manager.
  return action.href.startsWith("https:") ? (
    <AppLaunchLink
      href={action.href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`開啟 ${name}`}
      className={look}
    >
      開啟
    </AppLaunchLink>
  ) : (
    <a href={action.href} aria-label={`開啟 ${name}`} className={look}>
      開啟
    </a>
  );
}

function CopyAction({ value, name }: { value: string; name: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <RowButton
      label={copied ? "已複製" : `複製 ${name}的位址`}
      onClick={() =>
        void navigator.clipboard.writeText(value).then(
          () => setCopied(true),
          () => toast.error("無法複製，請點開後長按選取。"),
        )
      }
    >
      {copied ? "已複製" : "複製"}
    </RowButton>
  );
}

/** The page a service has on its machine; null where it opens in a sheet instead. */
export function serviceView(machine: UsableMachine, service: UsableService): ConnectView | null {
  if (!machine.canOpen) return null;
  const at = { name: "machine", machine: machine.name } as const;
  if (service.type.key === "ssh") return { ...at, page: "ssh" };
  return service.declared ? { ...at, page: "service", service: service.name } : null;
}

/** One service: what it is, where it is, and one action. The row itself opens its page. */
export function ServiceRow({
  machine,
  service,
  nav,
  onSheet,
  usable = true,
}: {
  machine: UsableMachine;
  service: UsableService;
  nav: ConnectNav;
  /** false: listed for who manages the machine, but not open to them. */
  usable?: boolean;
  /** Opens the service in a sheet, for one without a page. */
  onSheet: () => void;
}) {
  const view = serviceView(machine, service);
  const { type, name, port, url, sources } = service;
  const action = usable ? serviceAction(machine, service) : null;
  // The type is said unless the name says it: 「data · SMB」.
  const said = name.toLowerCase().startsWith(type.name) || name === type.short;
  const look = {
    as: "div" as const,
    icon: type.icon,
    // A service that kept its type's own name reads as the type: 「SMB」, not 「smb」.
    title: name === type.name ? type.short : name,
    subtitle: [
      service.closed
        ? "還不能登入"
        : // Without a share only the public URL opens, not the machine's own address.
          url && !sources.length
          ? url.replace("https://", "")
          : serviceAddress(type, meshAddress(machine.name), port),
      // Last, so a narrow row cuts this and not the address: the icon says it too.
      type.key !== "other" && !said && type.short,
    ]
      .filter(Boolean)
      .join(" · "),
    chevron: !action,
    // The action lies over the row, not inside its link; this keeps its place.
    trailing: action && (
      <span aria-hidden className="invisible text-[15px]">
        {words[action.kind]}
      </span>
    ),
    muted: !machine.online || service.closed,
  };
  return (
    <li className="relative">
      {view ? (
        <NavigationRow {...look} href={nav.href(view)} onNavigate={() => nav.go(view)} />
      ) : (
        <NavigationRow {...look} onClick={onSheet} />
      )}
      {action && (
        <span className="absolute inset-y-0 right-4 flex items-center">
          <ServiceAction machine={machine} service={service} />
        </span>
      )}
    </li>
  );
}
