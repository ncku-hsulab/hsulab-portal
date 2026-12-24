import {
  Cctv,
  Database,
  EthernetPort,
  Folder,
  Globe,
  Monitor,
  Radio,
  ScreenShare,
  SquareTerminal,
  type LucideIcon,
} from "lucide-react";
import type { Service } from "../api/types";

/*
 * What a service is, read from its protocol and port: the one table every page names ports with.
 * Nothing here is signed or stored. hsulab-cli has the same table with the same keys.
 */

export type ServiceKey =
  | "ssh"
  | "smb"
  | "http"
  | "rdp"
  | "vnc"
  | "postgres"
  | "mysql"
  | "rtmp"
  | "rtsp"
  | "other";

export type ServiceType = {
  key: ServiceKey;
  /** In a choice; `short` in a row, a list of ports or a label on the map. */
  label: string;
  short: string;
  icon: LucideIcon;
  /** How a new one is declared. */
  protocol: "HTTP" | "TCP";
  /** Prefilled, and left out of the address. */
  port: number | null;
  /** The name a new one gets, before it is made unique. */
  name: string;
  /** What opens it: the web terminal, a link this computer handles, its public URL, or nothing. */
  open: "terminal" | "link" | "url" | "copy";
  /** The scheme of its link, and of the address people paste into another program. */
  scheme?: string;
};

export const serviceTypes: readonly ServiceType[] = [
  {
    key: "ssh",
    label: "SSH",
    short: "SSH",
    icon: SquareTerminal,
    protocol: "TCP",
    port: 22,
    name: "ssh",
    open: "terminal",
  },
  {
    key: "smb",
    label: "SMB 檔案分享",
    short: "SMB",
    icon: Folder,
    protocol: "TCP",
    port: 445,
    name: "smb",
    open: "link",
    scheme: "smb",
  },
  {
    key: "http",
    label: "網頁",
    short: "網頁",
    icon: Globe,
    protocol: "HTTP",
    port: 80,
    name: "web",
    open: "url",
    scheme: "http",
  },
  {
    key: "rdp",
    label: "遠端桌面 RDP",
    short: "RDP",
    icon: Monitor,
    protocol: "TCP",
    port: 3389,
    name: "rdp",
    open: "copy",
  },
  {
    key: "vnc",
    label: "螢幕共享 VNC",
    short: "VNC",
    icon: ScreenShare,
    protocol: "TCP",
    port: 5900,
    name: "vnc",
    open: "copy",
  },
  {
    key: "postgres",
    label: "PostgreSQL",
    short: "PostgreSQL",
    icon: Database,
    protocol: "TCP",
    port: 5432,
    name: "postgres",
    open: "copy",
  },
  {
    key: "mysql",
    label: "MySQL",
    short: "MySQL",
    icon: Database,
    protocol: "TCP",
    port: 3306,
    name: "mysql",
    open: "copy",
  },
  {
    key: "rtmp",
    label: "RTMP",
    short: "RTMP",
    icon: Radio,
    protocol: "TCP",
    port: 1935,
    name: "rtmp",
    open: "copy",
    scheme: "rtmp",
  },
  {
    key: "rtsp",
    label: "RTSP",
    short: "RTSP",
    icon: Cctv,
    protocol: "TCP",
    port: 554,
    name: "rtsp",
    open: "copy",
    scheme: "rtsp",
  },
  {
    key: "other",
    label: "其他",
    short: "其他",
    icon: EthernetPort,
    protocol: "TCP",
    port: null,
    name: "tcp",
    open: "copy",
  },
];

const byKey = new Map(serviceTypes.map((type) => [type.key, type]));
export const serviceType = (key: ServiceKey) => byKey.get(key)!;

export function typeOf({ protocol, port }: Pick<Service, "protocol" | "port">): ServiceType {
  if (protocol === "HTTP") return serviceType("http");
  return (
    (protocol === "TCP" &&
      serviceTypes.find((type) => type.protocol === "TCP" && type.port === port)) ||
    serviceType("other")
  );
}

type Range = { proto: "TCP" | "UDP"; from: number; to: number };

/** 「TCP 445」, 「TCP 9000–9010」: the port itself, as a detail or in a document to sign. */
export const portNumber = ({ proto, from, to }: Range) =>
  `${proto} ${from === to ? from : `${from}–${to}`}`;

/** What a port is called: 「SMB」, else its number. */
export function portName(range: Range): string {
  const type = range.from === range.to ? typeOf({ protocol: range.proto, port: range.from }) : null;
  return type && type.key !== "other" ? type.short : portNumber(range);
}

/** 「SMB、TCP 9000」: the ports of a rule, by what they are. */
export function portText(ports: "all" | readonly Range[]): string {
  if (ports === "all") return "所有 TCP、UDP 連接埠及 ping";
  return ports.length ? ports.map(portName).join("、") : "只看狀態";
}

/** 「SMB · TCP 445」, 「TCP 9000」: a declared service's second line. */
export function serviceDetail(service: Pick<Service, "protocol" | "port">): string {
  const type = typeOf(service);
  const number = `${service.protocol === "UDP" ? "UDP" : "TCP"} ${service.port}`;
  return type.key === "other" ? number : `${type.short} · ${number}`;
}

/** Where to connect: the port only when it is not the type's own. */
export const serviceAddress = (type: ServiceType, host: string, port: number | null) =>
  port === null || port === type.port ? host : `${host}:${port}`;

/** What 「複製」 takes: a whole address for programs that ask for one. */
export function copyAddress(type: ServiceType, host: string, port: number | null): string {
  const address = serviceAddress(type, host, port);
  return type.scheme && type.open !== "link" ? `${type.scheme}://${address}` : address;
}

/**
 * The systems that differ in how an address is opened. Phones and tablets are "other": they cannot
 * join Connect, so an address there is only to pass on. An iPad says it is a Mac with a touch screen.
 */
export type Device = "mac" | "windows" | "other";
export const deviceOf = (userAgent: string, touchPoints = 0): Device =>
  /Windows/.test(userAgent)
    ? "windows"
    : /Macintosh/.test(userAgent) && touchPoints <= 1
      ? "mac"
      : "other";
