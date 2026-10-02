import { Loader2 } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import type { CreateApplicationInput } from "@/api/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ApplicationRolePicker } from "./application-role-picker";

type AppType = CreateApplicationInput["type"];
type AppRole = CreateApplicationInput["roles"][number];

const types: { value: AppType; label: string }[] = [
  { value: "BOOKMARK", label: "BOOKMARK · 書籤" },
  { value: "OIDC", label: "OIDC · 單一登入" },
  { value: "SAML", label: "SAML · 單一登入" },
  { value: "FORWARD_AUTH", label: "ForwardAuth · 前置驗證" },
];

function Hint({ children }: { children: ReactNode }) {
  return <p className="text-xs leading-5 text-muted-foreground">{children}</p>;
}

/** A new directory entry, created disabled; enabling is a separate, checked step. */
export function CreateApplicationDialog({
  open,
  onOpenChange,
  busy,
  onSubmit,
  error,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy: boolean;
  onSubmit: (input: CreateApplicationInput) => Promise<boolean>;
  error?: ReactNode;
}) {
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [type, setType] = useState<AppType>("BOOKMARK");
  const [url, setUrl] = useState("");
  const [oidcClientId, setOidcClientId] = useState("");
  const [roles, setRoles] = useState<AppRole[]>(["member"]);
  const [directoryRoles, setDirectoryRoles] = useState<AppRole[]>(["member"]);
  const [formError, setFormError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (directoryRoles.length === 0 || (type !== "BOOKMARK" && roles.length === 0)) {
      setFormError("請為每組設定至少選擇一個角色；要隱藏入口可在建立後關閉列表顯示。");
      return;
    }
    setFormError("");
    const created = await onSubmit({
      slug: slug.trim(),
      name: name.trim(),
      description: description.trim(),
      category: category.trim(),
      type,
      url: url.trim(),
      roles: type === "BOOKMARK" ? directoryRoles : roles,
      directoryRoles,
      ...(type === "OIDC" ? { oidcClientId: oidcClientId.trim() } : {}),
    });
    if (created) {
      setSlug("");
      setName("");
      setDescription("");
      setCategory("");
      setType("BOOKMARK");
      setUrl("");
      setOidcClientId("");
      setRoles(["member"]);
      setDirectoryRoles(["member"]);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-2xl sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>建立應用草稿</DialogTitle>
          <DialogDescription>
            建立後預設未啟用；啟用是獨立操作，伺服器會再次檢查接入設定。
          </DialogDescription>
        </DialogHeader>
        <form id="create-app-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="app-name">應用名稱</Label>
            <Input
              id="app-name"
              required
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="app-slug">Slug</Label>
            <Input
              id="app-slug"
              required
              minLength={3}
              maxLength={64}
              pattern="[a-z][a-z0-9-]{2,63}"
              title="小寫英文字母開頭，後接小寫字母、數字或連字號，長度 3–64。"
              value={slug}
              onChange={(event) => setSlug(event.target.value)}
              className="font-mono"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="app-category">分類</Label>
            <Input
              id="app-category"
              required
              maxLength={80}
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="app-type">接入類型</Label>
            <Select
              value={type}
              onValueChange={(value) => {
                const selected = types.find((item) => item.value === value);
                if (selected) setType(selected.value);
              }}
            >
              <SelectTrigger id="app-type" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {types.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="app-url">目的網址</Label>
            <Input
              id="app-url"
              required
              type="url"
              maxLength={2048}
              placeholder="https://example.org"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
            <Hint>
              伺服器只接受 HTTPS；localhost／127.0.0.1 可用 HTTP。不可包含帳密、查詢參數或片段。
            </Hint>
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="app-description">說明</Label>
            <Textarea
              id="app-description"
              maxLength={500}
              rows={3}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          {type === "OIDC" && (
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="app-client">OIDC client ID</Label>
              <Input
                id="app-client"
                required
                maxLength={120}
                value={oidcClientId}
                onChange={(event) => setOidcClientId(event.target.value)}
                className="font-mono"
              />
              <Hint>需與伺服器已配置的 client ID 一致；在此填寫不會建立 OIDC client。</Hint>
            </div>
          )}
          <div className="grid gap-4 sm:col-span-2">
            <ApplicationRolePicker
              id="create-directory-role"
              label="目錄可見角色"
              hint="只決定誰在我的應用看得到入口，不授予登入或應用內權限。"
              value={directoryRoles}
              onChange={setDirectoryRoles}
            />
            {type !== "BOOKMARK" && (
              <ApplicationRolePicker
                id="create-access-role"
                label="允許登入角色"
                hint="身份服務／gateway 獨立檢查；隱藏入口仍可讓已授權者直達。"
                value={roles}
                onChange={setRoles}
              />
            )}
            {formError && (
              <p role="alert" className="text-sm text-destructive">
                {formError}
              </p>
            )}
          </div>
          <p className="rounded-xl bg-muted px-4 py-3 text-xs leading-6 text-muted-foreground sm:col-span-2">
            {type === "BOOKMARK"
              ? "BOOKMARK 只管理入口目錄的可見性；知道網址的人能否進入，仍由目的網站決定。"
              : "OIDC、SAML 與 ForwardAuth 的身份服務／gateway 設定必須先在伺服器完成；建立草稿不代表已配置或通過互通測試。"}
          </p>
        </form>
        {error}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            className="rounded-full"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button type="submit" form="create-app-form" className="rounded-full" disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            {busy ? "建立中…" : "建立未啟用草稿"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
