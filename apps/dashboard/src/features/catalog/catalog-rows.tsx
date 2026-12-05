import type { LucideIcon } from "lucide-react";

type Tone = "warn" | "bad";

/** One entry in 應用目錄 (directory-list's EntryRow): icon, name, address, quiet columns, state. */
export type CatalogRow = {
  id: string;
  href: string;
  icon: LucideIcon;
  /** The icon's colour (one per kind). */
  iconClass: string;
  title: string;
  /** Shown in full on wide screens, cut on phones. */
  address: string;
  /** Quieter text after the address, e.g. "→ 10.70.50.20:8888" or the owner. */
  detail?: string;
  /** Aligned columns on wide screens (type, ingress, access); read out on phones. */
  columns?: { label: string; sub?: string; tone?: Tone }[];
  /** States worth noticing (待套用, 未啟用), as small text at the end. */
  /** `title` is the full wording when the label is a shortened one. */
  status?: { label: string; tone?: Tone; title?: string }[];
  /** Switched off: dimmed. */
  muted?: boolean;
  /** A `data-tour` anchor (自架服務 rows, for 邀請外部人員). */
  tour?: string;
};
