import { Loader2 } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { assignedRoles } from "@/api/contract";
import type { CreateApplicationInput } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
    const created = await onSubmit({
      slug: slug.trim(),
      name: name.trim(),
      description: description.trim(),
      category: category.trim(),
      type,
      url: url.trim(),
      roles,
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
          <fieldset className="grid gap-2 sm:col-span-2">
            <legend className="mb-2 text-sm font-medium">目錄角色</legend>
            <div className="flex flex-wrap gap-2">
              {assignedRoles.map((role) => (
                <label
                  key={role}
                  htmlFor={`app-role-${role}`}
                  className="flex h-10 cursor-pointer items-center gap-2.5 rounded-full border border-border bg-card px-3.5 has-data-[state=checked]:border-primary/30 has-data-[state=checked]:bg-accent/60"
                >
                  <Checkbox
                    id={`app-role-${role}`}
                    checked={roles.includes(role)}
                    onCheckedChange={() => toggleRole(role)}
                  />
                  <span className="font-mono text-sm">{role}</span>
                </label>
              ))}
            </div>
            <Hint>角色會送交伺服器判斷入口可見／接入範圍，不取代目的應用內的權限控管。</Hint>
            {formError && (
              <p role="alert" className="text-sm text-destructive">
                {formError}
              </p>
            )}
          </fieldset>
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
