import { useState } from "react";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { CopyRow, Row, Section } from "@ncku-hsulab/ui/list";

/**
 * A machine's addresses (2026-12-06: the 位址 row ran off the screen). The row shows the first
 * address and how many more; tapping it lists every address to copy, IPv4 first, each with the
 * kind of network when the address itself tells.
 */

export type AddressKind = "lan" | "vpn" | "public" | "link-local" | "loopback" | "unknown";

export const addressKindLabel: Record<AddressKind, string> = {
  lan: "區網",
  vpn: "VPN",
  public: "公開",
  "link-local": "鏈路本地",
  loopback: "本機",
  unknown: "位址",
};

const order: AddressKind[] = ["lan", "vpn", "public", "unknown", "link-local", "loopback"];

export type MachineAddress = { address: string; family: 4 | 6; kind: AddressKind };

function ipv4Kind(parts: number[]): AddressKind {
  const [a = 0, b = 0] = parts;
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "lan";
  // 100.64.0.0/10: carrier-grade NAT, which mesh VPNs (Tailscale and the like) use.
  if (a === 100 && b >= 64 && b <= 127) return "vpn";
  if (a === 169 && b === 254) return "link-local";
  if (a === 127) return "loopback";
  return "public";
}

function ipv6Kind(address: string): AddressKind {
  const head = address.toLowerCase().split("%")[0] ?? "";
  if (head === "::1") return "loopback";
  const first = Number.parseInt(head.split(":")[0] || "0", 16);
  if ((first & 0xffc0) === 0xfe80) return "link-local";
  if ((first & 0xfe00) === 0xfc00) return "lan";
  if ((first & 0xe000) === 0x2000) return "public";
  return "unknown";
}

/** One address: its family and, when the address shows it, the kind of network. */
export function classifyAddress(raw: string): MachineAddress {
  const address = raw.trim().replace(/\/\d+$/, "");
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  if (v4) {
    const parts = v4.slice(1).map(Number);
    if (parts.every((part) => part <= 255)) return { address, family: 4, kind: ipv4Kind(parts) };
  }
  if (address.includes(":")) return { address, family: 6, kind: ipv6Kind(address) };
  return { address, family: 4, kind: "unknown" };
}

/** IPv4 first, then IPv6; in each, LAN · VPN · public, link-local last. Duplicates once. */
export function sortAddresses(addresses: string[]): MachineAddress[] {
  const seen = new Set<string>();
  return addresses
    .map(classifyAddress)
    .filter((item) => (seen.has(item.address) ? false : (seen.add(item.address), true)))
    .map((item, index) => ({ item, index }))
    .sort(
      (a, b) =>
        a.item.family - b.item.family ||
        order.indexOf(a.item.kind) - order.indexOf(b.item.kind) ||
        a.index - b.index,
    )
    .map(({ item }) => item);
}

/** The 位址 row: the first address and how many more; opens the full list. */
export function AddressRow({ addresses }: { addresses: string[] }) {
  const [open, setOpen] = useState(false);
  const sorted = sortAddresses(addresses);
  const first = sorted[0];
  if (!first) return null;
  const more = sorted.length - 1;
  return (
    <>
      <Row
        label="位址"
        mono
        value={
          <>
            {first.address}
            {more > 0 && <span className="ml-1.5 font-sans text-muted-foreground">+{more}</span>}
          </>
        }
        onClick={() => setOpen(true)}
        chevron
      />
      <AddressSheet open={open} onOpenChange={setOpen} addresses={sorted} />
    </>
  );
}

function AddressSheet({
  open,
  onOpenChange,
  addresses,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  addresses: MachineAddress[];
}) {
  const groups = [
    { caption: "IPv4", items: addresses.filter((item) => item.family === 4) },
    { caption: "IPv6", items: addresses.filter((item) => item.family === 6) },
  ].filter((group) => group.items.length > 0);
  return (
    <EditSheet
      open={open}
      onOpenChange={onOpenChange}
      title="位址"
      info="機器回報的網路位址。連線請用 Connect 的名稱，位址可能會變。"
    >
      {groups.map((group) => (
        <Section key={group.caption} caption={group.caption}>
          {group.items.map((item) => (
            <CopyRow key={item.address} label={addressKindLabel[item.kind]} value={item.address} />
          ))}
        </Section>
      ))}
    </EditSheet>
  );
}
