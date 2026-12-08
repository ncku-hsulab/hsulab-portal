import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import { DelayedFallback, LoadError } from "@ncku-hsulab/ui/loading";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { ActionRow, Footnote, Section } from "@ncku-hsulab/ui/list";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import { ImageUp, Loader2, Trash2 } from "lucide-react";
import { Component, lazy, Suspense, useRef, useState, type ReactNode } from "react";
import { ICON_SWATCHES } from "@/lib/icon-colors";
import { timedImport } from "@/lib/slow-requests";
import { AppTile } from "@/components/app-tile";

/**
 * A 圖示庫 choice in progress: a glyph (none yet), the tile's background (null: none, links
 * only) and, without a background, the glyph's colour (null: the chip's text colour).
 */
export type IconChoice = { icon: string | null; color: string | null; glyphColor: string | null };
/** A saved 圖示庫 choice, as the API returns and takes it. */
export type IconPresetChoice = { icon: string; color: string | null; glyphColor: string | null };
/** Which 我的應用 size the preview shows: an app's 40 px tile or a link chip's 16 px icon. */
export type IconPreviewKind = "app" | "link";
type Mode = "library" | "upload";

// The glyph set (~1.3 MB compressed) loads only when a picker opens. A failed download is
// retried with a fresh lazy component (React keeps a rejected one).
const loadLibrary = () => lazy(timedImport("IconLibrary", () => import("./icon-library")));
let IconLibrary = loadLibrary();

export const uploadHint =
  "PNG、JPEG 或 WebP，最多 2 MiB。不透明的方形圖會填滿圖示，透明的標誌會留白邊。";
const MAX_UPLOAD = 2 * 1024 * 1024;

/**
 * Choosing an icon for an app or one of its links (UI-PATTERNS: a short task in an EditSheet).
 * 圖示庫 renders a Hugeicons glyph on a colour of the person's choice, the glyph's own colour
 * derived from it; 上傳圖片 sends an image. Rows then show the stored image either way.
 */
export function IconPicker({
  open,
  onOpenChange,
  title,
  name,
  preview,
  current,
  busy,
  onPreset,
  onUpload,
  onRemove,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** The app's or link's name, for the preview. */
  name: string;
  preview: IconPreviewKind;
  /** The icon now: its image, and the 圖示庫 choice it was made from (null for an upload). */
  current: { source: string | null; preset: IconPresetChoice | null };
  busy: boolean;
  onPreset: (choice: IconPresetChoice) => Promise<boolean>;
  onUpload: (file: File) => Promise<boolean>;
  onRemove: () => Promise<boolean>;
}) {
  // An uploaded image opens on 上傳圖片; a preset or nothing on 圖示庫.
  const [mode, setMode] = useState<Mode>(current.source && !current.preset ? "upload" : "library");
  const [choice, setChoice] = useState<IconChoice>(
    current.preset
      ? { ...current.preset }
      : // A link starts on the chip itself; an app on a tile.
        { icon: null, color: preview === "link" ? null : ICON_SWATCHES[5], glyphColor: null },
  );
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const slow = useDelayedPending(busy);
  const unchanged =
    choice.icon === current.preset?.icon &&
    choice.color === current.preset?.color &&
    choice.glyphColor === current.preset?.glyphColor;
  const done = (ok: boolean) => ok && onOpenChange(false);

  return (
    <EditSheet
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      info={
        mode === "upload"
          ? uploadHint
          : preview === "link"
            ? "可不加底色，圖示直接放在連結上；加了底色時，圖示顏色會自動搭配。"
            : "圖示會放在你選的底色上，顏色自動搭配。"
      }
      busy={busy}
      {...(mode === "library"
        ? {
            submitLabel: "套用",
            disabled: !choice.icon || unchanged,
            onSubmit: () => {
              if (choice.icon && !busy)
                void onPreset({
                  icon: choice.icon,
                  color: choice.color,
                  // The glyph's own colour only without a background.
                  glyphColor: choice.color === null ? choice.glyphColor : null,
                }).then(done);
            },
          }
        : {})}
    >
      <div className="px-4 pb-4 sm:px-0">
        <Segmented
          label="圖示來源"
          value={mode}
          stretch
          options={[
            { value: "library", label: "圖示庫" },
            { value: "upload", label: "上傳圖片" },
          ]}
          onChange={setMode}
        />
      </div>
      {mode === "library" ? (
        <LibraryBoundary>
          <Suspense
            fallback={
              <DelayedFallback>
                <div
                  aria-busy
                  className="flex h-[min(60dvh,480px)] items-center justify-center gap-2 text-[15px] text-muted-foreground"
                >
                  <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
                  載入圖示
                </div>
              </DelayedFallback>
            }
          >
            <IconLibrary value={choice} onChange={setChoice} name={name} preview={preview} />
          </Suspense>
        </LibraryBoundary>
      ) : (
        <>
          <div className="mb-6 flex min-h-[3.75rem] items-center gap-3 rounded-2xl bg-card px-4 py-2.5 group-surface">
            {preview === "app" ? (
              <>
                <AppTile name={name} source={current.source} className="size-10 text-base" />
                <span className="min-w-0 truncate text-[15px] font-medium">{name}</span>
              </>
            ) : (
              <span className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-full bg-muted px-3 text-[13px] font-medium">
                {current.source && (
                  <img
                    src={current.source}
                    alt=""
                    className="size-4 shrink-0 rounded-[24%] object-contain"
                  />
                )}
                <span className="truncate">{name}</span>
              </span>
            )}
          </div>
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              if (file.size > MAX_UPLOAD) return setError("圖片超過 2 MiB，請換一張較小的。");
              setError("");
              done(await onUpload(file));
            }}
          />
          <Section label="上傳圖片" footer={error || undefined}>
            <ActionRow
              icon={ImageUp}
              label="選擇圖片"
              disabled={slow}
              onClick={() => !busy && input.current?.click()}
            />
          </Section>
        </>
      )}
      {mode === "library" && (
        <Footnote className="-mt-4 mb-6">圖示來自 Hugeicons（MIT 授權）。</Footnote>
      )}
      {current.source && (
        <Section label="移除圖示">
          <ActionRow
            icon={Trash2}
            label="移除圖示"
            destructive
            disabled={slow}
            onClick={() => !busy && void onRemove().then(done)}
          />
        </Section>
      )}
    </EditSheet>
  );
}

/** A chunk that failed to download: one line and 重試, instead of breaking the page. */
class LibraryBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <LoadError
        message="圖示庫沒有載入。"
        onRetry={() => {
          IconLibrary = loadLibrary();
          this.setState({ failed: false });
        }}
      />
    ) : (
      this.props.children
    );
  }
}
