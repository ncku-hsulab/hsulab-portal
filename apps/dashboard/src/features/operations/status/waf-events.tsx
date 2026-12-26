import { useState } from "react";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { ActionRow, FieldRow, insetControl, Row, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { useResource } from "@/hooks/use-resource";
import { loadEvents } from "./client";

type Hit = Awaited<ReturnType<typeof loadEvents>>["items"][number];
function describe(name: string) {
  if (name === "hsulab/check") return "手動測試";
  if (name === "crowdsecurity/vpatch-env-access") return "環境設定檔探測";
  if (name.startsWith("942")) return "疑似 SQL 注入";
  if (name.startsWith("941")) return "疑似跨站腳本";
  if (name.startsWith("930")) return "本機檔案存取";
  return name.replace("crowdsecurity/vpatch-", "").replaceAll("-", " ");
}
const when = (hit: Hit) => new Date(hit.time * 1000).toLocaleString("zh-TW", { hour12: false });
export function WafEvents() {
  const [selected, setSelected] = useState<Hit | null>(null);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const wanted = new URLSearchParams();
    for (const key of ["site", "rule"]) {
      const value = params.get(key);
      if (value) wanted.set(key, value);
    }
    return wanted.toString();
  });
  const [resource, reload] = useResource(
    (signal) => loadEvents(query, signal),
    ["admin", "waf-events", query],
    false,
    true,
  );
  const params = new URLSearchParams(query);
  const valid = /^WAF-[A-Z0-9]{5,9}-[A-F0-9]{12}$/i.test(input);
  function search(next: string) {
    if (query === next) reload();
    else setQuery(next);
    setSelected(null);
  }
  return (
    <>
      <Section
        caption="事件查驗"
        footer="只保留命中紀錄，最長 7 天。查驗碼依來源與時間比對，可能有多筆結果。"
      >
        <FieldRow id="waf-ref" label="查驗碼">
          <input
            id="waf-ref"
            className={insetControl}
            autoComplete="off"
            spellCheck={false}
            maxLength={26}
            placeholder="WAF-…"
            value={input}
            onChange={(e) => setInput(e.target.value.trim().toUpperCase())}
            onKeyDown={(e) => {
              if (e.key === "Enter" && valid) search("ref=" + input);
            }}
          />
        </FieldRow>
        <ActionRow label="查詢" disabled={!valid} onClick={() => search("ref=" + input)} />
        {query && (
          <ActionRow
            label="清除篩選"
            onClick={() => {
              setInput("");
              search("");
            }}
          />
        )}
      </Section>
      <Section
        caption="最近命中"
        info="最多顯示最新 50 筆。單一請求可能同時觸發攔截與觀察規則，可用事件 ID 核對。"
      >
        {Array.from(params).map(([k, v]) => (
          <ValueRow
            key={k}
            label={k === "site" ? "網站" : k === "rule" ? "規則" : "查驗碼"}
            value={v}
          />
        ))}
        <ActionRow
          label={
            resource.status === "error"
              ? "載入失敗，重試"
              : resource.status === "loading"
                ? "載入中"
                : "重新整理"
          }
          onClick={reload}
          disabled={resource.status === "loading"}
        />
        {resource.status === "ready" &&
          (resource.value.items.length ? (
            resource.value.items.map((hit, i) => (
              <Row
                key={hit.id + i}
                label={(hit.blocked ? "攔截" : "觀察") + " · " + hit.site}
                detail={when(hit) + " · " + hit.rules.map((r) => describe(r.name)).join("、")}
                onClick={() => setSelected(hit)}
              />
            ))
          ) : (
            <ValueRow label="符合條件" value="沒有紀錄" />
          ))}
      </Section>
      <EditSheet
        open={!!selected}
        onOpenChange={(v) => {
          if (!v) setSelected(null);
        }}
        title="請求明細"
      >
        {selected && (
          <>
            <Section caption={selected.blocked ? "已攔截" : "僅觀察"}>
              <ValueRow label="網站" value={selected.site} />
              <ValueRow label="時間" value={when(selected)} />
              <ValueRow label="來源 IP" mono value={selected.ip} />
              <ValueRow label="方法" value={selected.method} />
              <ValueRow label="路徑" mono value={selected.path} />
              <ValueRow label="事件 ID" mono value={selected.id} />
            </Section>
            {selected.rules.map((r, i) => (
              <Section key={r.name + i} caption={describe(r.name)}>
                <ValueRow label="規則" value={r.name} />
                <ValueRow label="命中欄位" value={r.zones.join("、") || "未提供"} />
              </Section>
            ))}
            <Section caption="請求標頭" footer="隱藏識別路徑、查詢值、憑證和本文。">
              {Object.entries(selected.headers).map(([key, value]) => (
                <ValueRow key={key} label={key} value={value} />
              ))}
            </Section>
          </>
        )}
      </EditSheet>
    </>
  );
}
