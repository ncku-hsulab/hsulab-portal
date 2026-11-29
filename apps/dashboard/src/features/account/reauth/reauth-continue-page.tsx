import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { BrandMark } from "@/app/components/brand-mark";
import { BackToPortal } from "@/components/back-to-portal";
import { Button } from "@/components/ui/button";
import { ReauthDialog } from "./reauth-dialog";

/**
 * 確認是你本人 on behalf of a sign-in step (the HsuLab CLI's re-verification): the same dialog
 * as for sensitive account changes, then back to the validated continuation URL. Cancelling
 * leaves the sign-in where it was; nothing is approved here.
 */
export function ReauthContinuePage({ userId, returnTo }: { userId: string; returnTo: string }) {
  const [asking, setAsking] = useState(true);
  return (
    <div className="w-full max-w-sm text-center">
      <BrandMark className="mx-auto size-11" />
      <h1 className="mt-5 text-xl font-semibold">確認是你本人</h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        HsuLab CLI 要求重新驗證，才能執行需要確認本人的操作。完成後會回到核准頁面。
      </p>
      {!asking && (
        <>
          <output className="mt-4 block text-sm leading-6">
            已取消重新驗證，裝置沒有取得任何權限。
          </output>
          <Button className="mt-5 rounded-full" onClick={() => setAsking(true)}>
            <RotateCcw />
            重新驗證
          </Button>
          <BackToPortal quiet className="mt-2 flex w-fit mx-auto" />
        </>
      )}
      <ReauthDialog
        open={asking}
        userId={userId}
        onDone={(ok) => {
          if (ok) window.location.assign(returnTo);
          else setAsking(false);
        }}
      />
    </div>
  );
}
