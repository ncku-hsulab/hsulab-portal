import { useEffect, useState } from "react";
import type { AppRoute } from "../client";

type Lease = NonNullable<AppRoute["lease"]>;

function ago(iso: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "剛剛";
  if (minutes < 60) return `${minutes} 分鐘前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小時前`;
  return `${Math.floor(hours / 24)} 天前`;
}

/**
 * A route `hsulab expose` keeps alive: 「臨時 · 剩 2 分鐘」 for one that goes when its computer
 * stops reporting, 「服務 · 最後回報 3 分鐘前」 for a background service that stays.
 */
export function leaseLabel(lease: Lease, now: number): string {
  if (lease.kind === "SERVICE")
    return lease.lastSeenAt ? `服務 · 最後回報 ${ago(lease.lastSeenAt, now)}` : "服務";
  if (!lease.expiresAt) return "臨時";
  const left = Math.ceil((Date.parse(lease.expiresAt) - now) / 60_000);
  return left > 0 ? `臨時 · 剩 ${left} 分鐘` : "臨時 · 即將移除";
}

/** The same in a list's narrow status column: 「服務 · 3 分鐘前」, 「臨時 · 剩 2 分」. */
export function leaseShortLabel(lease: Lease, now: number): string {
  if (lease.kind === "SERVICE")
    return lease.lastSeenAt ? `服務 · ${ago(lease.lastSeenAt, now)}` : "服務";
  if (!lease.expiresAt) return "臨時";
  const left = Math.ceil((Date.parse(lease.expiresAt) - now) / 60_000);
  return left > 0 ? `臨時 · 剩 ${left} 分` : "臨時 · 即將移除";
}

/** The current time, refreshed every 30 s so lease labels stay true while the page is open. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}
