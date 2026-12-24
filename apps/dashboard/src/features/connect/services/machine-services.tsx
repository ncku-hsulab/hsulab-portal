import { Section } from "@ncku-hsulab/ui/list";
import type { ConnectNav } from "../connect-page";
import { useNetwork } from "../network/model";
import { useMachineSheet } from "./machine-sheet";
import { ServiceRow } from "./service-row";
import type { UsableMachine } from "./usable";

/** What I can use on a machine, on its own page: the rows of 服務 for this one. */
export function MachineServices({ machine, nav }: { machine: UsableMachine; nav: ConnectNav }) {
  const [network] = useNetwork();
  const sheet = useMachineSheet({
    usable: [machine],
    network: network.status === "ready" ? network.value : null,
    nav,
    onAsk: () => null,
  });
  if (!machine.services.length) return null;
  return (
    <Section caption="你可以使用">
      {machine.services.map((service) => (
        <ServiceRow
          key={service.key}
          machine={machine}
          service={service}
          nav={nav}
          onSheet={() => sheet.open(machine.id, service.key)}
        />
      ))}
      {sheet.sheet}
    </Section>
  );
}
