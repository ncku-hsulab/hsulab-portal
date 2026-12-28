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
      "確認該路徑是否為預期的公開資源，並查看同一事件是否另有攔截規則。",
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
