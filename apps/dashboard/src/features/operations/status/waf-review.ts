import type { loadEvents } from "./client";
type Hit = Awaited<ReturnType<typeof loadEvents>>["items"][number];

export function requests(items: Hit[]) {
  const grouped = new Map<string, Hit>();
  for (const h of items) {
    const current = grouped.get(h.id);
    if (!current) grouped.set(h.id, h);
    else {
      const [first, second] = h.blocked ? [h, current] : [current, h];
      grouped.set(h.id, { ...first, rules: [...first.rules, ...second.rules] });
    }
  }
  return [...grouped.values()];
}

export function explainRule(name: string, site: string) {
  if (name === "hsulab/check")
    return ["這是管理員驗證封鎖頁的測試規則。", "核對測試時間及查驗碼，避免把驗證流量當成攻擊。"];
  if (name === "crowdsecurity/vpatch-git-config")
    return [
      "路徑符合 Git、SVN 或 Mercurial 的管理檔案特徵。若這些檔案公開，可能洩漏程式庫位置或版本資訊。",
      "先核對是否有授權掃描。若同一來源短時間探測多種設定檔，較像自動掃描。可比對請求摘要中保留的路徑與服務存取日誌。",
    ];
  if (name === "crowdsecurity/vpatch-env-access")
    return [
      "規則將路徑轉為小寫後，比對是否以 .env 結尾。這類檔案可能包含服務密鑰。",
      "公開範例檔與封鎖頁驗證也可能命中。核對部署清單與測試時間，確認敏感檔未公開。",
    ];
  if (name === "930130")
    return [
      "請求的檔案名稱符合敏感檔案清單，常見於設定檔或原始碼探測。",
      "Vite 的 /@fs/ 模組也可能命中。核對允許讀取的目錄、實際路徑和服務回應。",
    ];
  if (name.startsWith("942"))
    return [
      "欄位內容有類似 SQL 語法的特徵，規則無法得知資料庫是否執行了查詢。",
      site === "grafana.infra.hsulab.net"
        ? "Grafana 的正常查詢也可能觸發。核對當時的儀表板更新或查詢紀錄。"
        : "搜尋、報表或程式碼文字也可能命中。比對正常操作與應用程式查詢紀錄。",
    ];
  if (name.startsWith("941"))
    return [
      "內容符合瀏覽器腳本或 HTML 注入特徵。",
      "富文字編輯器與程式碼範例也會包含標記。核對欄位用途及輸出編碼。",
    ];
  if (name.startsWith("913"))
    return [
      "規則辨識到與自動化掃描工具相似的特徵。",
      "比對健康檢查與授權掃描排程。用戶代理字串可自行填寫，不能用來證明身分。",
    ];
  if (name === "920420")
    return [
      "請求的 Content-Type 不在規則允許的類型中。這不代表 HTTP 語法錯誤。",
      "對照下方的 Content-Type。若 GET 沒有本文，請檢查用戶端或轉送層是否額外加上這個標頭。",
    ];
  if (name === "911100")
    return [
      "HTTP 方法不在規則預設清單中。",
      "核對這個 API 是否接受該方法，例如 PATCH 更新或 DELETE 刪除。",
    ];
  if (name.startsWith("932"))
    return [
      "命中命令執行特徵，無法由此判斷是否真的執行。",
      site === "pve.infra.hsulab.net"
        ? "核對虛擬機操作紀錄、操作者與時間。"
        : "核對參數用途和同時段的服務日誌。",
    ];
  if (name.startsWith("920") || name.startsWith("911"))
    return [
      "請求的方法、格式或編碼偏離規則預期。",
      "核對 API 支援的方法與代理轉送格式，舊版客戶端也可能命中。",
    ];
  if (name.startsWith("930"))
    return [
      "路徑含有與本機檔案存取相關的特徵。",
      "對照正常檔案下載或靜態資源路徑，再查應用程式的存取結果。",
    ];
  if (name.startsWith("crowdsecurity/vpatch-CVE-"))
    return [
      "請求符合已知漏洞的偵測特徵。",
      "核對目標服務使用的軟體與版本是否受影響。即使已修補，掃描仍可能命中。",
    ];
  return [
    "規則比對到下列請求欄位，原始命中值未保存。",
    "核對同一時間的授權測試、正常操作與服務日誌。單憑這筆紀錄無法判定意圖。",
  ];
}

// The API limit counts rule hits, before grouping by request.
export function olderCursor(items: Pick<Hit, "cursor">[]) {
  return items.length === 50 ? String(items[49]!.cursor) : null;
}

export type Burst = Hit & { repeats?: Hit[] };

// Never coalesce blocks. A different source, matched field or media type starts a new series.
export function bursts(hits: Hit[], expanded: ReadonlySet<string>, selected?: string | null) {
  const rows: Burst[] = [];
  const latest = new Map<string, Burst>();
  for (const h of hits) {
    if (h.blocked || h.site === "other" || !h.rules.length) {
      rows.push(h);
      continue;
    }
    const assets =
      h.method === "GET" &&
      h.rules.length === 1 &&
      h.rules[0]?.name === "920420" &&
      /^\/_nuxt\/[\w.-]+\.(js|css|woff2|png|svg|webp)$/.test(h.path);
    const key = JSON.stringify([
      h.site,
      h.ip,
      h.method,
      h.protocol,
      assets ? "/_nuxt/*" : h.path,
      h.headers["user-agent"],
      h.headers["content-type"],
      h.rules,
    ]);
    const row = latest.get(key);
    if (row && Math.abs(row.time - h.time) < 600) {
      (row.repeats ??= [{ ...row }]).push(h);
    } else {
      const next = { ...h };
      rows.push(next);
      latest.set(key, next);
    }
  }
  return rows.flatMap((row): Burst[] => {
    if (!row.repeats) return [row];
    const group = { ...row, id: "group-" + row.id };
    return expanded.has(group.id) || row.repeats.some((h) => h.id === selected)
      ? [group, ...row.repeats]
      : [group];
  });
}

type Policy = Awaited<ReturnType<typeof import("./client").loadPolicy>>;
type Family = Policy["block"][number];
const families: Record<string, Family> = {
  "930": "files",
  "942": "sql",
  "941": "xss",
  "913": "scanner",
  "920": "protocol",
  "921": "protocol",
  "931": "code",
  "932": "code",
  "933": "code",
  "934": "code",
};

// Match the finite groups in the entrance's policy.py. Only retained fields can be replayed.
export function impact(
  hits: Hit[],
  block: Family[],
  exceptions: Policy["exceptions"],
  now: number,
) {
  const added = new Map<string, number>();
  let review = 0;
  let count = 0,
    released = 0;
  for (const h of hits) {
    const match = h.rules.find((r) => {
      if (r.name === "hsulab/check") return true;
      const group = r.name.startsWith("crowdsecurity/vpatch-")
        ? "patch"
        : /^\d{6}$/.test(r.name)
          ? families[r.name.slice(0, 3)]
          : undefined;
      return (
        group &&
        block.includes(group) &&
        !exceptions.some(
          (x) =>
            x.site === h.site &&
            x.method === h.method &&
            x.path === h.path &&
            x.rule === r.name &&
            (!x.until || x.until > now),
        )
      );
    });
    if (!match && h.blocked) released++;
    if (!match || h.blocked) continue;
    count++;
    if (
      h.method === "POST" &&
      ((h.site === "grafana.infra.hsulab.net" && h.path === "/api/ds/query") ||
        (h.site === "pve.infra.hsulab.net" &&
          /^\/api2\/(json|extjs)\/nodes\/[^/]+\/qemu\/\d+\/agent\/exec$/.test(h.path)))
    )
      review++;
    const label = [h.site, h.method, h.path, match.name].join(" · ");
    added.set(label, (added.get(label) ?? 0) + 1);
  }
  return { count, released, review, sites: [...added].sort((a, b) => b[1] - a[1]) };
}
