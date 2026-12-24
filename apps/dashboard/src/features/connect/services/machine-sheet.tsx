import { KeyRound, Server } from "lucide-react";
import { useState, type ReactNode } from "react";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { ActionRow, CopyRow, NavigationRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import type { ConnectNav } from "../connect-page";
import { meshAddress } from "../lib/format";
import type { NetworkSnapshot } from "../network/model";
import { nameHint, ServiceConnect } from "./service-connect";
import { ServiceRow } from "./service-row";
import type { UsableMachine } from "./usable";

/**
 * One machine, over the list or the map: the same service rows as 服務. A service without a page of
 * its own opens here too, in place of the rows.
 */
export function useMachineSheet({
  usable,
  network,
  nav,
  onAsk,
  extra,
}: {
  usable: readonly UsableMachine[];
  /** For a machine I have nothing on: its place in the network is all there is to say. */
  network: NetworkSnapshot | null;
  nav: ConnectNav;
  /** 請求存取 on this machine; null where there is nothing to ask for. */
  onAsk: (id: string) => (() => void) | null;
  /** More about a machine (its traffic, on the map). */
  extra?: (id: string) => ReactNode;
}) {
  const [open, setOpen] = useState<{ id: string; service?: string } | null>(null);
  const close = () => setOpen(null);
  /** The sheet gives way: only one thing is over the page at a time. */
  const leave = (run: () => void) => () => {
    close();
    run();
  };
  let sheet: ReactNode = null;
  const machine = usable.find((item) => item.id === open?.id);
  const other = !machine && network?.nodes.find((node) => node.id === open?.id);
  if (other) {
    const ask = onAsk(other.id);
    sheet = (
      <EditSheet
        open
        onOpenChange={(next) => !next && close()}
        title={other.name}
        description={describe(other.kind === "LAB" ? "實驗室" : other.owner, other.online)}
      >
        <Section label="存取">
          {ask ? (
            <ActionRow icon={KeyRound} label="請求存取" onClick={leave(ask)} />
          ) : (
            <ValueRow
              label="還沒有分享給你"
              detail={other.kind === "PERSONAL" ? `由 ${other.owner} 分享` : undefined}
            />
          )}
        </Section>
      </EditSheet>
    );
  } else if (open && machine) {
    const service = machine.services.find((item) => item.key === open.service);
    const ask = onAsk(machine.id);
    const page = { name: "machine", machine: machine.name, page: "overview" } as const;
    sheet = (
      <EditSheet
        open
        onOpenChange={(next) => !next && close()}
        title={service ? service.name : machine.name}
        description={
          service
            ? machine.name
            : describe(machine.mine ? "你的機器" : machine.owner, machine.online)
        }
      >
        {service ? (
          <ServiceConnect machine={machine} service={service} />
        ) : (
          <>
            {machine.services.length > 0 && (
              <Section caption="你可以使用">
                {machine.services.map((item) => (
                  <ServiceRow
                    key={item.key}
                    machine={machine}
                    service={item}
                    nav={{ ...nav, go: (view) => leave(() => nav.go(view))() }}
                    onSheet={() => setOpen({ id: machine.id, service: item.key })}
                  />
                ))}
              </Section>
            )}
            {extra?.(machine.id)}
            {machine.address && !machine.canOpen && (
              <Section caption="位址" info={nameHint}>
                <CopyRow label="名稱" value={meshAddress(machine.name)} stack />
                <CopyRow label="IP 位址" value={machine.address} stack />
              </Section>
            )}
          </>
        )}
        {(service || machine.canOpen || ask) && (
          <Section label="機器">
            {service ? (
              <NavigationRow
                icon={Server}
                title={machine.name}
                onClick={
                  machine.canOpen ? leave(() => nav.go(page)) : () => setOpen({ id: machine.id })
                }
              />
            ) : (
              machine.canOpen && (
                <NavigationRow
                  icon={Server}
                  title="查看機器"
                  href={nav.href(page)}
                  onNavigate={leave(() => nav.go(page))}
                />
              )
            )}
            {!service && ask && (
              <ActionRow icon={KeyRound} label="請求更多存取" onClick={leave(ask)} />
            )}
          </Section>
        )}
      </EditSheet>
    );
  }
  return { open: (id: string, service?: string) => setOpen({ id, service }), sheet };
}

const describe = (owner: string, online: boolean) =>
  [owner, online ? "線上" : "離線"].filter(Boolean).join(" · ");
