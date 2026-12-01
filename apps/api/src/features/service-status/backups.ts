import type { Prometheus } from "./prometheus.ts";
import { POD_NAMESPACE } from "./cluster.ts";

/**
 * 備份: when each backup CronJob (deploy/k8s/backup.mjs, `hsulab-backup-<mode>`) last
 * succeeded, from kube-state-metrics in the cluster's Prometheus. The same series the
 * HsuLabBackup*Stale alerts read, so the console and the alerts agree.
 */
export const BACKUP_PREFIX = "hsulab-backup-";
export const backupQuery = `max by (cronjob) (kube_cronjob_status_last_successful_time{namespace="${POD_NAMESPACE}",cronjob=~"${BACKUP_PREFIX}.+"})`;

export type BackupSchedule = {
  /** The CronJob's mode, e.g. `hourly` or `daily`. */
  name: string;
  lastSuccessAt: string | null;
};
export type Backups = { checkedAt: string; schedules: BackupSchedule[] };

/** The schedules Prometheus knows, by name; a missing or non-finite time is null. */
export async function readBackups(prometheus: Prometheus, now = Date.now()): Promise<Backups> {
  const samples = await prometheus.query(backupQuery, Math.floor(now / 1000));
  const schedules = samples
    .filter((sample) => (sample.labels.cronjob ?? "").startsWith(BACKUP_PREFIX))
    .map((sample) => ({
      name: sample.labels.cronjob!.slice(BACKUP_PREFIX.length),
      lastSuccessAt:
        sample.value !== null && sample.value > 0
          ? new Date(sample.value * 1000).toISOString()
          : null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { checkedAt: new Date(now).toISOString(), schedules };
}
