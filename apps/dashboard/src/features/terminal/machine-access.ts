import { ApiError } from "@/api/client";
import { getMachine, getMachineByName } from "@/features/connect/api/client";
import { isConnectError } from "@/features/connect/api/request";

/**
 * Which accounts the caller may open a terminal as on a machine: the `sshLogin` accounts Connect
 * reports for the caller (the same rule as `POST /ssh/certificates`). Connect and hsulabd
 * enforce it again; this only decides what the page offers.
 */

export type MachineAccess =
  | { status: "ready"; machine: string; online: boolean; accounts: string[] }
  | { status: "error"; problem: AccessProblem };

export type AccessProblem = "signed-out" | "not-found" | "no-ssh" | "unreachable";

export async function loadMachineAccess(name: string, signal: AbortSignal): Promise<MachineAccess> {
  try {
    const machine = await getMachineByName(name, signal);
    const detail = await getMachine(machine.id, signal);
    const accounts = detail.sshLogin?.accounts ?? [];
    if (!accounts.length) return { status: "error", problem: "no-ssh" };
    return { status: "ready", machine: detail.name, online: detail.online, accounts };
  } catch (failure) {
    if (signal.aborted) throw failure;
    if (failure instanceof ApiError && failure.status === 401)
      return { status: "error", problem: "signed-out" };
    if (isConnectError(failure) && (failure.httpStatus === 404 || failure.httpStatus === 403))
      return { status: "error", problem: "not-found" };
    return { status: "error", problem: "unreachable" };
  }
}

export const problemCopy: Record<AccessProblem, { title: string; line: string }> = {
  "signed-out": { title: "登入已結束", line: "重新登入後再開啟終端機。" },
  "not-found": { title: "找不到這台機器", line: "它可能已經移除，或沒有分享給你。" },
  "no-ssh": { title: "不能用 SSH 登入", line: "你在這台機器上沒有可登入的帳號。" },
  unreachable: { title: "無法連線", line: "HsuLab Connect 暫時沒有回應。" },
};
