import type { ReactNode } from "react";
import goSample from "../../../../../examples/gateway-identity/verify.go?raw";
import nodeSample from "../../../../../examples/gateway-identity/verify-node.mjs?raw";
import pythonSample from "../../../../../examples/gateway-identity/verify.py?raw";
import type { CodeSample } from "./code-block";

/**
 * The code samples of 說明 › 閘道身分標頭 (`::gateway-samples`). The samples are the very
 * files the API test suite runs (examples/gateway-identity), so what is shown is what works.
 */

export const PORTAL_ORIGIN = "https://portal.hsulab.net";
export const KEYS_URL = `${PORTAL_ORIGIN}/.well-known/hsulab-gateway-keys.json`;
export const EXAMPLE_HOST = "example.apps.hsulab.net";

const C = ({ children }: { children: ReactNode }) => (
  <code className="rounded-md bg-muted px-1 py-0.5 font-mono text-[0.92em]">{children}</code>
);

export const curlSample = `# 公開金鑰組
curl -s ${KEYS_URL}

# 用路由存取權杖呼叫範例應用，看閘道轉給服務的身分
curl -s -H "Authorization: Bearer $HSULAB_TOKEN" https://${EXAMPLE_HOST}/api/whoami

# 只解碼、不驗證：除錯時檢視 claims
printf '%s' "$JWS" | cut -d. -f2 | tr '_-' '/+' | base64 -d 2>/dev/null; echo`;

export const samples: readonly CodeSample[] = [
  {
    value: "node",
    label: "Node.js",
    code: nodeSample.trim(),
    note: (
      <>
        使用 <C>jose</C>：<C>createRemoteJWKSet</C> 會快取金鑰組，遇到未知 <C>kid</C> 時重新取得。
      </>
    ),
  },
  {
    value: "python",
    label: "Python",
    code: pythonSample.trim(),
    note: (
      <>
        使用 <C>pyjwt[crypto]</C>：<C>PyJWKClient</C> 快取金鑰組並在未知 <C>kid</C> 時重新取得。
      </>
    ),
  },
  {
    value: "go",
    label: "Go",
    code: goSample.trim(),
    note: "只用標準函式庫（Go 1.25+）。金鑰組快取 5 分鐘，未知 kid 時重新取得（最多每 10 秒一次）。",
  },
  { value: "curl", label: "curl", code: curlSample, note: "除錯用：檢視金鑰組與實際收到的身分。" },
];
