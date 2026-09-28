import { useState, type FormEvent } from "react";
import type { CreateApplicationInput } from "../api/client";
import { Panel } from "../ui";

type AppType = CreateApplicationInput["type"];
type AppRole = CreateApplicationInput["roles"][number];

const types: { value: AppType; label: string }[] = [
  { value: "BOOKMARK", label: "BOOKMARK · 書籤" },
  { value: "OIDC", label: "OIDC · 單一登入" },
  { value: "SAML", label: "SAML · 單一登入" },
  { value: "FORWARD_AUTH", label: "ForwardAuth · 前置驗證" },
];

const inputClass =
  "mt-2 w-full rounded-xl border border-line bg-white px-4 py-3 text-sm outline-none focus:border-[#8aad59]";

export function CreateApplicationForm({
  busy,
  onSubmit,
  onCancel,
}: {
  busy: boolean;
  onSubmit: (input: CreateApplicationInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [type, setType] = useState<AppType>("BOOKMARK");
  const [url, setUrl] = useState("");
  const [oidcClientId, setOidcClientId] = useState("");
  const [roles, setRoles] = useState<AppRole[]>(["member"]);
  const [formError, setFormError] = useState("");

  function toggleRole(role: AppRole) {
    setRoles((current) =>
      current.includes(role) ? current.filter((value) => value !== role) : [...current, role],
    );
    setFormError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (roles.length === 0) {
      setFormError("請至少選擇一個目錄角色。");
      return;
    }
    setFormError("");
    await onSubmit({
      slug: slug.trim(),
      name: name.trim(),
      description: description.trim(),
      category: category.trim(),
      type,
      url: url.trim(),
      roles,
      ...(type === "OIDC" ? { oidcClientId: oidcClientId.trim() } : {}),
    });
  }

  return (
    <Panel className="mb-7 p-6 sm:p-8">
      <div className="mb-7">
        <h2 className="text-xl font-semibold">建立應用草稿</h2>
        <p className="text-muted mt-2 text-sm leading-6">
          建立後預設未啟用；啟用是獨立操作，伺服器會再次檢查接入設定。
        </p>
      </div>
      <form onSubmit={submit} className="grid gap-5 sm:grid-cols-2">
        <label className="block text-sm font-medium">
          應用名稱
          <input
            required
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={inputClass}
          />
        </label>
        <label className="block text-sm font-medium">
          Slug
          <input
            required
            minLength={3}
            maxLength={64}
            pattern="[a-z][a-z0-9-]{2,63}"
            title="小寫英文字母開頭，後接小寫字母、數字或連字號，長度 3–64。"
            value={slug}
            onChange={(event) => setSlug(event.target.value)}
            className={inputClass}
          />
        </label>
        <label className="block text-sm font-medium">
          分類
          <input
            required
            maxLength={80}
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            className={inputClass}
          />
        </label>
        <label className="block text-sm font-medium">
          接入類型
          <select
            value={type}
            onChange={(event) => {
              const selected = types.find((item) => item.value === event.target.value);
              if (selected) setType(selected.value);
            }}
            className={inputClass}
          >
            {types.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-medium sm:col-span-2">
          目的網址
          <input
            required
            type="url"
            maxLength={2048}
            placeholder="https://example.org"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            className={inputClass}
          />
          <span className="text-muted mt-2 block text-xs leading-5">
            伺服器只接受 HTTPS；localhost／127.0.0.1 可用 HTTP。不可包含帳密、查詢參數或片段。
          </span>
        </label>
        <label className="block text-sm font-medium sm:col-span-2">
          說明
          <textarea
            maxLength={500}
            rows={3}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            className={inputClass}
          />
        </label>
        {type === "OIDC" && (
          <label className="block text-sm font-medium sm:col-span-2">
            OIDC client ID
            <input
              required
              maxLength={120}
              value={oidcClientId}
              onChange={(event) => setOidcClientId(event.target.value)}
              className={inputClass}
            />
            <span className="text-muted mt-2 block text-xs leading-5">
              需與伺服器已配置的 client ID 一致；在此填寫不會建立 OIDC client。
            </span>
          </label>
        )}
        <fieldset className="sm:col-span-2">
          <legend className="text-sm font-medium">目錄角色</legend>
          <div className="mt-3 flex flex-wrap gap-5">
            {(["member", "admin"] as const).map((role) => (
              <label key={role} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={roles.includes(role)}
                  onChange={() => toggleRole(role)}
                  className="size-4 accent-[#355b3c]"
                />
                {role}
              </label>
            ))}
          </div>
          <p className="text-muted mt-2 text-xs leading-5">
            角色會送交伺服器判斷入口可見／接入範圍，不取代目的應用內的權限控管。
          </p>
          {formError && (
            <p role="alert" className="mt-2 text-sm text-[#9c4734]">
              {formError}
            </p>
          )}
        </fieldset>
        <p className="text-muted rounded-xl bg-paper px-4 py-3 text-xs leading-6 sm:col-span-2">
          {type === "BOOKMARK"
            ? "BOOKMARK 只管理入口目錄的可見性；知道網址的人能否進入，仍由目的網站決定。"
            : "OIDC、SAML 與 ForwardAuth 的身份服務／gateway 設定必須先在伺服器完成；建立草稿不代表已配置或通過互通測試。"}
        </p>
        <div className="flex flex-wrap gap-3 sm:col-span-2">
          <button
            type="submit"
            disabled={busy}
            className="min-h-11 rounded-full bg-forest px-6 text-sm font-semibold text-white hover:bg-[#314536] disabled:opacity-50"
          >
            {busy ? "建立中…" : "建立未啟用草稿"}
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="min-h-11 rounded-full border border-line px-6 text-sm hover:bg-paper disabled:opacity-50"
          >
            取消
          </button>
        </div>
      </form>
    </Panel>
  );
}
