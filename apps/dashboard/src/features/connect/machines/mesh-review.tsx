import { CopyRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { canonicalize } from "@/lib/connect-jcs";
import type { MeshGrant } from "../signing/mesh";
import { portName, portNumber, portText } from "../services/types";
import { sourceName } from "./mesh-rules";

/** Every rule of the version about to be signed: what changes first, then what stays, in full. */
export function MeshReview({
  before,
  after,
  names,
  first,
}: {
  before: MeshGrant[];
  after: MeshGrant[];
  names: ReadonlyMap<string, string>;
  /** The machine's first Mesh version: everything in it is new. */
  first: boolean;
}) {
  const previous = new Map(before.map((g) => [g.id, g]));
  const retained = new Set(after.map((g) => g.id));
  const removed = before.filter((g) => !retained.has(g.id));
  const statusOf = (g: MeshGrant) => {
    if (!retained.has(g.id)) return first ? "不加入" : "移除";
    const prior = previous.get(g.id);
    if (first || !prior) return "新增";
    return canonicalize(prior) === canonicalize(g) ? "保留" : "修改";
  };
  const rows = [...after, ...removed].map((grant) => ({ grant, status: statusOf(grant) }));
  rows.sort((a, b) => Number(a.status === "保留") - Number(b.status === "保留"));
  return (
    <>
      {!after.length && (
        <Section>
          <ValueRow label="不允許任何 Mesh 連線" />
        </Section>
      )}
      {rows.map(({ grant: g, status }) => {
        const who = g.grantee;
        const prior = previous.get(g.id);
        const old = prior?.ports;
        // In a changed rule, the ports it did not have before.
        const added = (range: { proto: string; from: number; to: number }) =>
          status === "修改" &&
          old !== undefined &&
          old !== "all" &&
          !old.some((r) => r.proto === range.proto && r.from <= range.from && r.to >= range.to);
        return (
          <Section key={g.id} caption={status + " · " + sourceName(who, names)}>
            {"id" in who && <CopyRow label="來源 ID" value={who.id} stack />}
            {g.deviceKey && (
              <CopyRow
                label={["只限", names.get(`device/${g.deviceKey}`) ?? "一台電腦"].join(" ")}
                value={g.deviceKey}
                stack
              />
            )}
            {who.type === "user" && <CopyRow label="身分金鑰" value={who.chainRootKeyId} stack />}
            {g.ports === "all" || !g.ports.length ? (
              <ValueRow label={portText(g.ports)} />
            ) : (
              g.ports.map((p, i) => (
                <ValueRow
                  key={i}
                  label={
                    // 「SMB」 with its port, else the protocol and the numbers.
                    (portName(p) === portNumber(p) ? p.proto : portName(p)) +
                    (added(p) ? " · 新增" : "")
                  }
                  value={
                    portName(p) === portNumber(p)
                      ? portNumber(p).slice(p.proto.length + 1)
                      : portNumber(p)
                  }
                />
              ))
            )}
            {g.sshAccounts?.map((a) => (
              <ValueRow
                key={a}
                label={
                  "SSH 帳號" +
                  (status === "修改" && !prior?.sshAccounts?.includes(a) ? " · 新增" : "")
                }
                value={a}
              />
            ))}
            {!g.sshAccounts?.length && g.ports === "all" && (
              <ValueRow label="SSH 登入" value="未開放" />
            )}
            <ValueRow label="生效時間" value={new Date(g.startsAt).toLocaleString("zh-TW")} stack />
            {"id" in who && (
              <ValueRow
                label="到期時間"
                value={g.expiresAt ? new Date(g.expiresAt).toLocaleString("zh-TW") : "不限期"}
                stack
              />
            )}
            {"id" in who && (
              <ValueRow label="閒置失效" value={g.idleExpiry ? g.idleExpiry + " 天" : "不會"} />
            )}
          </Section>
        );
      })}
    </>
  );
}
