# 供應鏈與部署安全稽核（唯讀）

- 範圍：`hsulab-portal` @ `07e50f28f5a6bf08bdf190fb5f4675da2e9ac502`（含兩個服務的 deploy/k8s、Flux、備份）、`hsulab-web` @ `f53156cb99117aeedbd352085a7347c94efe5b9d`
- 已讀：兩邊 `AGENTS.md`、`portal/deploy/k8s/README.md`、`portal/docs/CI-CD.md`、`DEPLOYMENT.md`、`docs/NAS-DSM.md`、`docs/PROVIDER-INVENTORY.md`、`SHARED-TRAEFIK.md`，以及所有 workflow、Dockerfile、`render.mjs`、`flux.mjs`、`backup.mjs`、`poll-release.sh`、`receive-release.sh`、`run-backup-job.sh`、`backup-job.sh`、`tunnel-route.sh`、`receive-backup.sh`、systemd unit、`deploy/nas/runners.yaml`
- 方法：未修改任何 repo 檔案、沒有 commit、沒有更改 GitHub 設定、沒有送正式環境流量。GitHub 只做唯讀 GET（MCP `list_branches`/`list_tags`，`gh api` GET）。actions/checkout 的原始碼在 scratchpad 另外 fetch 下來閱讀，沒有執行。
- 分類：**程式碼已確認**／**正式設定待查**／**已排除**。凡是 repo 裡找不到證據的，都標「正式環境待確認」。

## 0. GitHub 端唯讀查詢結果（當作證據使用）

| 查詢 | 結果 | 意義 |
|---|---|---|
| `repos/ncku-hsulab/{web,portal}` | `private: true`、`allow_forking: false` | 私有 repo，沒有 fork PR |
| `branches/main/protection` | **403 "Upgrade to GitHub Pro or make this repository public to enable this feature."** | 這個組織方案下，私有 repo **無法啟用 branch protection** |
| `rulesets` | 同一則 403 訊息 | **tag／branch ruleset 也無法使用**（目前不存在任何 tag 保護） |
| `tags/protection` | 404（舊 API 已移除） | — |
| `environments`、`actions/runners`、`actions/permissions` | 被本 session proxy 擋下（403） | 無法驗證，列為正式設定待查 |
| 同名 branch／tag | web 的 branch：`admin-ui-overhaul, feature/publication-showcase, fix/delete-anything, fix/member-account-takeover, fix-portal-links, main`；tag：`v0.1.0…v0.1.40`。portal 的 branch：`main, rename-release-names`；tag：`v0.1.0…v0.1.47` | **目前沒有任何與 tag 同名的 branch**，所以 Finding A1 現在沒有被利用 |

推論（可信度高，但仍需正式確認）：組織使用 GitHub Free 方案。依 GitHub 文件，Free／Team 方案的私有 repo 不能設定 environment 的 required reviewers 與 wait timer；Free 方案的私有 repo 甚至沒有 environment secrets 與 deployment branch policy。**因此 `environment: production`／`cloudflare-mail` 很可能沒有任何審核關卡**，`CLOUDFLARE_MAIL_API_TOKEN` 也可能只是 repo-level secret。本報告的威脅模型因此是：**任何對 repo 有 write 權限的人，或任何能取得 write 權限的人（例如 Finding B2 的 GitHub App 路徑），都可以直接跑到正式環境。**

---

## Part A：建置與發佈供應鏈

### A1. Web `release.yml` 的 `image` job 用未限定 ref checkout；遇到同名 branch 時會優先取 branch
- **分類**：程式碼已確認（前提已用 checkout 原始碼驗證）
- **嚴重度**：中（單獨看）；跟 A2/A3 合併看時，屬於「同一群人」能做的事情之一
- **可信度**：高
- **位置**：`hsulab-web/.github/workflows/release.yml:72-74`（`ref: ${{ github.event.release.tag_name || inputs.version }}`，沒有 `refs/tags/` 前綴）。同一檔案的 `:49-51`（verify）與 `:117-119`（publish）都用 `refs/tags/...`。Portal 的 `release.yml:73-75`、`:131-133`、`:159-161` 全部用 `refs/tags/`，**Portal 沒有這個問題**。
- **前提驗證**：釘選的 `actions/checkout@11d5960a326750d5838078e36cf38b85af677262` 就是 `v4`／`v4.4.0`（`git ls-remote` 確認，commit「backport fixes to releases-v4 (#2524)」，2026-07-16）。
  - `src/input-helper.ts:79-95`：有指定 `ref` 而且不是 40 位 SHA 時，`commit` 為空，`fetchDepth` 預設 1。
  - `src/ref-helper.ts:107-113` `getRefSpec`：未限定 ref 會同時 fetch `+refs/heads/${ref}*` 與 `+refs/tags/${ref}*`。
  - `src/ref-helper.ts:52-63` `getCheckoutInfo`：**先檢查 `branchExists(origin/${ref})`，存在就 checkout branch**，否則才用 `refs/tags/${ref}`。
  - 結論：前提成立。只要存在名為 `v0.1.41` 的 branch，release `v0.1.41` 的 image 就會從 branch 內容建置。
- **可達路徑**：write 權限者在 tag 發佈前後推一個與 tag 同名的 branch（branch 無保護，人人可推）→ `verify` 用 `refs/tags/v…` 驗 CI 成功 → `image` 建置 branch 上未經 CI 的程式碼並推 `hsulab-web:v…` → `publish` 寫入的 `revision` 是 tag commit，看起來完全正常 → Flux／receiver 部署。
- **影響**：已驗證的 commit 與實際建置的內容不一致，metadata 的 `revision` 也會誤導事後稽核。
- **既有控制**：`verify` 檢查 CI；目前沒有同名 branch。
- **建議修法**：`verify` 輸出 `commit=$(git rev-parse HEAD)`，所有後續 job 改成 `ref: ${{ needs.verify.outputs.commit }}`，再加上 `[[ $(git rev-parse HEAD) == "$EXPECTED" ]]`。最少也要把 `:74` 改成 `refs/tags/...`。
- **Regression／CI check**：新增 workflow lint（`actionlint` 加一支小 script），斷言所有 `actions/checkout` 的 `with.ref` 必須是 `needs.verify.outputs.commit` 或以 `refs/tags/` 開頭。也可在 `deploy/k8s/check-*.mjs` 風格的測試裡 parse YAML 驗證。

### A2. 各 job 會分別重新解析 tag，沒有綁定同一個已驗證的 SHA（tag 可能在 job 之間被改）
- **分類**：程式碼已確認。tag 能否被 force-push 屬於正式設定待查，但依第 0 節，目前**沒有任何 tag 保護**。
- **嚴重度**：中　**可信度**：高
- **位置**：兩個 repo 的 `release.yml` 中，verify、image、mail（portal）、publish 每個 job 都各自 checkout `refs/tags/$VERSION`（web `:49,:72,:117`；portal `:73,:131,:159`）。publish 的 `revision` 取自 publish job 自己 checkout 的 HEAD（web `:141,:144`；portal `:183,:186`）。
- **可達路徑**：release 發佈 → verify（t0）通過 → 在 image job 開始前 `git push -f origin <sha>:refs/tags/vX` → image 建置新的 commit。另一條路：數天後對 image 或 publish job 按「Re-run failed jobs」，會重新解析目前的 tag。
- **影響**：CI 驗證與建置產物脫鉤。Portal 的 mail job 還會用變更後的 commit 部署 Cloudflare Worker。
- **既有控制**：`release.sh` 會拒絕重複的版本，但只對本機流程有效，擋不住手動 force-push。
- **建議修法**：同 A1，由 verify 輸出 SHA，所有 job 用該 SHA checkout 並比對。release 事件可以再比對 `github.sha`。長期應升級方案並設定 tag ruleset（禁止更新／刪除 `v*`）。
- **Regression**：在 release workflow 加一步 `test "$(git rev-parse HEAD)" = "${{ needs.verify.outputs.commit }}"`，並用上面的 lint 確認每個 job 都有這一步。

### A3. Flux／receiver 對發佈 metadata 沒有簽章與來源驗證：任何 `packages:write` 都能直接部署到正式環境，`production` environment 關卡可以繞過
- **分類**：程式碼已確認（核心）＋正式設定待查（GHCR package 權限、environment 設定）
- **嚴重度**：**高**（考慮 B1/B2 的影響時接近嚴重）　**可信度**：高
- **位置**：
  - `portal/deploy/k8s/flux.mjs:30-39`：`OCIRepository` 用 `ref: { tag: "stable" }`，**沒有 `verify`（cosign／notation）**，也沒有 digest 或 semver 釘選。
  - `portal/deploy/k8s/poll-release.sh:15-33`：只用 regex 檢查欄位格式，`releaseID` 只是 `sha256(version,image,dashboard)` 這種自我一致的 checksum，不是 MAC 或簽章。`revision` 只檢查格式，沒有和 tag、CI 比對。
  - `portal/deploy/k8s/receive-release.sh:13-21`：只要求 image 是 `ghcr.io/ncku-hsulab/<repo>@sha256:<64hex>`，**不驗證 image 簽章、provenance，也不檢查是否對應 CI 驗證過的 commit**。
  - publish 階段（web `:143-146`；portal `:185-188`）用 `GITHUB_TOKEN`（`packages: write`）推送 `<repo>-release:$VERSION` 並重新標記 `stable`。
- **可達路徑**：
  1. write 權限者推一個 branch，加入新的 workflow（`on: push`，`permissions: packages: write`）。workflow 定義取自該 branch，不需要 PR、審核或 `production` environment。
  2. 這個 workflow 用 `GITHUB_TOKEN` 推任意 image 到 `ghcr.io/ncku-hsulab/hsulab-web`，再用 `flux push artifact` 推出格式合法的 ConfigMap，`flux tag artifact --tag=stable`。
  3. Flux 每分鐘拉取 → kustomize SA patch ConfigMap → host 上的 root receiver（`hsulab-release.timer`，每 60 秒）執行 warm、plan、migration Job，再 `set image`。
  - 其他路徑：`image` job 本身沒有 environment 關卡，卻持有 `packages: write`。組織成員可直接對 package 有 write 權限（正式設定待查）。
- **影響**：完全繞過 CI、verify 與 `PRODUCTION_DEPLOY_ENABLED`／`production` environment，任意程式碼會在正式環境中帶著 `web-runtime`／`portal-runtime` 全部 secret 執行（見 B1）。也可以**降版**到含已知漏洞的舊 image（receiver 沒有版本單調性檢查，`poll-release.sh` 只比對與上次是否相同）。
- **既有控制**：receiver 不執行 artifact 提供的任何指令或 manifest（已確認，見 A9）；Flux SA 只能 patch 自己的 ConfigMap（`flux.mjs:12-20`，已確認）；`ghcr-pull-secret` 據稱是唯讀（正式環境待確認）。這些控制限制了「artifact 能做什麼」，但限制不了「部署哪個 image」。
- **建議修法**：
  1. 發佈端用 cosign keyless 簽 artifact 與 image，Flux 設定 `spec.verify: {provider: cosign, matchOIDCIdentity: [{issuer: "^https://token.actions.githubusercontent.com$", subject: "^https://github.com/ncku-hsulab/hsulab-web/.github/workflows/release.yml@refs/tags/v[0-9]+\\.[0-9]+\\.[0-9]+$"}]}`。不過在沒有 tag 保護的情況下，writer 仍可推 tag 並改 release.yml，所以這只能把攻擊面縮到 tag 推送。
  2. 更強的做法：由維護者在本機（`release.sh`）用硬體金鑰的 cosign key 簽名，Flux `verify.secretRef` 與 receiver（在 host 上 `cosign verify` image digest）只信這把公鑰，金鑰不放進 GitHub。
  3. receiver 拒絕版本號小於目前已部署版本的請求，除非另有本機 operator 標記檔（rollback allowlist）。
  4. 考慮升級 GitHub Team 方案，以啟用 tag／branch ruleset、environment deployment branch policy 與 environment secrets（required reviewers 在私有 repo 需要 Enterprise）。
- **Regression**：在 `deploy/k8s/check-receive.mjs` 加入「未簽章、簽章身分不符、降版」三種 fixture，必須被拒絕；`flux.mjs` 輸出必須包含 `spec.verify`（CI 斷言）。

### A4. 手動 recovery（`workflow_dispatch`）沿用可變的 GHCR tag，沒有把 digest 綁回原始建置
- **分類**：程式碼已確認
- **嚴重度**：中　**可信度**：高
- **位置**：web `release.yml:97-106`；portal `:110-123`。`docker buildx imagetools inspect ghcr.io/...:$VERSION`，只要求 digest 格式正確。
- **前提**：GHCR tag 可以被任何 `packages:write` 覆寫（同 A3）。
- **可達路徑**：攻擊者覆寫 `hsulab-portal:v0.1.47` → 維運人員依 CI-CD.md 做 recovery → verify 確認 release 與 CI 都正常 → image job 取得被換掉的 digest → 正式部署。
- **影響**：recovery 流程會讓維運人員誤以為部署的是「已驗證的舊版」。
- **既有控制**：verify 確認 release 不是 draft／prerelease，且 tag commit 的 main CI 成功；不過 workflow 定義本身來自被 dispatch 的 ref（`main` 或該 tag），所以檔案內的檢查擋不了 writer。
- **建議修法**：發佈時把 digest 寫進 GitHub Release asset 或 attestation（`actions/attest-build-provenance`），recovery 時用 `gh attestation verify --repo ... --signer-workflow` 驗證 digest，或改從已簽章的舊 `<repo>-release:$VERSION` artifact 取 digest，並以 A3 的公鑰驗證。
- **Regression**：recovery 步驟加入 attestation 驗證；CI lint 禁止 `imagetools inspect ...:$VERSION` 不經驗證就直接輸出。

### A5. 私有 repo 無法使用 branch／tag 保護與 environment reviewers（設定面）
- **分類**：正式設定待查（有強烈證據）
- **嚴重度**：高（是 A1–A4、A6 能被利用的根本前提）　**可信度**：中高（API 403 訊息明確；environment 是否有 reviewers 無法直接讀取）
- **證據**：第 0 節。兩個 `main` 都顯示 `protected:false`，branch protection API 與 rulesets API 都回應「需要升級方案」。
- **影響**：main 可被直接推送；不需要 review；tag 可被建立、移動或刪除；`production` environment 很可能沒有審核者。`docs/CI-CD.md` 寫的「`PRODUCTION_DEPLOY_ENABLED=true` permits promotion in the `production` environment」是旗標，不是存取控制。
- **建議**：升級方案（Team：可用 ruleset、environment secrets、deployment branches）；或把正式環境的信任根移出 GitHub（A3 第 2 點）。限制 write collaborator 名單，所有成員強制 2FA（正式環境待確認）。
- **需要人工在 GitHub 確認的項目**：組織方案；collaborator 與 team 的 write 名單；`production`／`cloudflare-mail` environment 是否存在、reviewers 與 deployment branches 設定；`CLOUDFLARE_MAIL_API_TOKEN` 是 repo secret 還是 environment secret；Actions「allowed actions」清單；預設 workflow token 權限；「Allow GitHub Actions to create and approve pull requests」；GHCR 各 package（`hsulab-web`、`hsulab-portal`、`hsulab-portal-dashboard`、`hsulab-*-release`、`hsulab-backup`）的「Manage Actions access」與個人 write 權限；是否有跨 repo 寫入 package 的設定（例如 web repo 能否寫 `hsulab-portal-release`）。

### A6. 舊的 NAS self-hosted runner 掛載 `docker.sock`（若仍在註冊）
- **分類**：正式環境待確認
- **嚴重度**：**嚴重（若仍在線）**　**可信度**：低到中（repo 只能證明曾經安裝）
- **位置**：`portal/deploy/nas/runners.yaml:3-26`（`/var/run/docker.sock` 與整個 `${HSULAB_ROOT}` 都掛進 runner，label `hsulab-nas-deploy`）、`deploy/nas/runner.sh`。`REQUIREMENTS.md:11` 記錄 2026-10-02「已安裝…runners」。K8s README 只說舊的 NAS application writer 與 connector 已停止，**沒有提到 runner 是否已撤除**。
- **可達路徑**：writer 推一個 branch，workflow 設 `runs-on: [self-hosted, hsulab-nas-deploy]` → 透過 docker.sock 在 NAS 上取得 root 等效權限 → 讀取 `/volume1/hsulab-backups/...recovery-keys.../backup-decrypt.key` 以及所有加密備份。
- **影響**：所有備份（含全部 runtime Secret）可被解密。
- **建議**：在 GitHub repo 的 Settings → Actions → Runners 確認並移除；在 NAS 上 `docker ps` 確認 `hsulab-runners` 已停止並刪除，同時撤銷 registration token。
- **Regression**：CI lint 禁止 workflow 出現 `self-hosted`（目前確實沒有，`grep` 已確認）。另由維運定期檢查 runner 清單應為空。

### A7. 其他 workflow 衛生項目
| 項目 | 結論 | 分類 | 證據 |
|---|---|---|---|
| 頂層 `permissions` | 兩個 repo 的所有 workflow 頂層都是 `contents: read`；job 只在需要時提升到 `packages: write`、`actions: read` | 已排除（設計正確） | web `release.yml:20-21,29-31,66-68,113-115`；portal 同；`ci.yml:7-8`；`infrastructure.yml:12-13,21-23` |
| Portal `mail` job 權限 | 沒有 job-level `permissions`，繼承 `contents: read` | 已排除 | portal `release.yml:124-148` |
| `pull_request_target`、`workflow_run`、`issue_comment` | 不存在 | 已排除 | `grep` 為空 |
| `run:` 內的 `${{ github.event.* }}` script injection | 不存在；所有不可信值都經 `env:` 傳入，`VERSION` 另以 regex 驗證；`runs-on` 表達式只對應三個常數 | 已排除 | web `:33-48,:76-78`；portal 同 |
| `persist-credentials` | 所有 checkout 都是 `false` | 已排除 | 全部 checkout |
| 第三方 action 釘選 | 全部用 40 位 SHA：checkout(v4.4.0)、setup-node、oven-sh/setup-bun、actions/cache、docker/setup-buildx、login、build-push、jdx/mise-action | 已排除（SHA 釘選）／低：`setup-buildx-action` 未指定 `version`，會下載浮動的 buildx 與 `moby/buildkit:buildx-stable-1`；`mise-action` 下載 mise 2026.8.16 時沒有設定 `sha256` 輸入 | web `:79,:85,:121`；portal `:80-86,:163` |
| 沒有 Dependabot、CODEOWNERS | SHA 釘選後缺少更新機制，容易累積已知漏洞 | 低，程式碼已確認 | `.github/` 只有 `workflows` |
| PR build 是否暴露 secrets | `ci.yml` 只用 `ci-only-*` 假憑證，沒有引用 `secrets.*`；fork 已停用 | 已排除（CI）／**正式設定待查**：同 repo branch 的 PR 或 push 可讀取 repo-level secrets。若 `CLOUDFLARE_MAIL_API_TOKEN` 不是 environment secret（Free 方案很可能如此），任何 writer 都可在 branch workflow 中外洩 | `ci.yml:33-42` |
| 快取污染 | bun cache key 含 OS、版本與 `hashFiles('bun.lock')`；PR 快取限定在 PR ref，tag／main 讀不到。release 的 `type=gha` scope 只由 tag run 寫入，tag 之間互不可讀，實際上沒有命中（`mode=max` 幾乎沒有效果）。唯一風險：任何人可直接推無保護的 main，污染 main 的 bun cache，portal `mail` job 用 `restore-keys` 前綴還原後再 `bun install` → 拿到 Cloudflare token。但這個權限等同直接改 main 程式碼 | 低，程式碼已確認 | portal `release.yml:139-144`、`ci.yml:44-49` |
| Docker base image 是否用 digest | 只有 `postgres@sha256:d74e…` 與 CI 的 `amazon/aws-cli@sha256` 用 digest。其他都是 tag：`oven/bun:1.3.14`、`node:24.20.0-bookworm-slim`、**`nginx:1.28-alpine`（浮動 patch）**、`traefik:v3.7.13`、`rustfs/rustfs:1.0.0`、`cloudflare/cloudflared:2026.9.3`；CI 的 `postgres:17` 也是浮動 | 中低，程式碼已確認 | web `Dockerfile:2,15`；portal `Dockerfile:2,3,17,32`；`backup.Dockerfile:2,9`；`render.mjs:17,199,335` |
| 依賴安裝 lifecycle script | web `Dockerfile:5` 用 `--ignore-scripts`；portal `Dockerfile:9` 與 `backup.Dockerfile:6` 沒有（bun 預設只執行 `trustedDependencies` 的 script，`package.json` 沒有這個設定） | 低 | — |
| `workflow_call` on `ci.yml` | 私有 repo，只有同 repo 或被授權的 repo 能呼叫 | 已排除／低 | `ci.yml:6` |
| 從舊 tag dispatch recovery | 允許 `ref_type==tag && ref_name==VERSION`，會執行**該舊 tag 版本的 release.yml**（可能缺少之後的修正） | 低 | web／portal `:45` |
| backup image 建置 | `infrastructure.yml` 在 main push 時以 `packages: write` 推 `hsulab-backup:${sha}`；正式環境只用手動審核的 digest（README 已記錄目前的 digest） | 低（需要 operator 主動採用） | `infrastructure.yml:33-47`、`backup.mjs:1-3` |

### A8. Flux 拉的是什麼
- `OCIRepository`：`oci://ghcr.io/ncku-hsulab/<repo>-release`，**tag `stable`**（可變），每分鐘輪詢，`secretRef: ghcr-pull-secret`，**沒有 `verify`**（`flux.mjs:30-39`）。程式碼已確認。
- `Kustomization`：`prune:false`，用 `serviceAccountName: <repo>-release` impersonate；Role 只有 configmaps get/list/watch，以及對單一 ConfigMap 的 patch/update（`flux.mjs:8-28,41-63`）。程式碼已確認：artifact 夾帶其他資源會因 RBAC 失敗。kustomize-controller 是否強制 impersonation（`--default-service-account` 或 multi-tenancy lockdown）屬於正式環境待確認。
- 實際的 image 一律以 digest 部署（receiver regex），**這部分正確**；問題在於「哪個 digest」沒有被簽章綁定（A3）。

### A9. `poll-release.sh`／`receive-release.sh` 的輸入處理（已排除注入）
- 所有欄位都經嚴格 regex 驗證後才使用（`poll-release.sh:13-23`；`receive-release.sh:6-21`），只透過 `jq --arg` 或引號變數傳遞；`sed -i "s|^WEB_IMAGE=.*|WEB_IMAGE=$image|"`（`:127-130`）的值只含 `[a-z0-9/.:@-]`，無法注入。`10#$major` 的算術只接受數字。**已排除命令注入**。
- `token` 讀取後立即 `unset`（`:24`）。
- 以 root 在 host 上執行的只有 kubectl 與 jq；新 image 只在叢集 Pod 內執行（warm、plan、migration Job，`automountServiceAccountToken:false`，`drop ALL`）。**artifact 不會在 host 上執行程式碼**，已確認。
- 剩餘風險（低）：plan Job 由新 image 執行，其輸出 `PLAN online` 決定是否走線上流程（`:46-53`）；惡意 image 可以略過停機與停寫流程。不過惡意 image 本身早已擁有 DB 權限，所以影響有限。

---

## Part B：服務程序被入侵後的影響範圍

### 各 Pod 的安全設定總表（`render.mjs`，程式碼已確認；套用到正式環境的狀態待確認）

| Workload | UID | runAsNonRoot | readOnlyRootFS | caps | allowPrivEsc | seccomp | SA token | 位置 |
|---|---|---|---|---|---|---|---|---|
| web `app`、booking-expiry | image `USER bun`（1000） | **未設** | **否**（程式碼由 `--chown=bun:bun` 複製，app 可改寫自己的 `node_modules`／`dist`） | drop ALL | false | **未設**（K3s 預設 Unconfined，除非 kubelet 開了 `--seccomp-default`，正式環境待確認） | false | `render.mjs:48,57,334-383`；web `Dockerfile:18-25` |
| portal `api`、`inventory` | image `USER node`（1000） | 未設 | 否（同上，`--chown=node:node`） | drop ALL | false | 未設 | false | `render.mjs:384-445`；portal `Dockerfile:22-27` |
| portal `dashboard`（nginx） | **root**（image 沒有 USER） | 未設 | 否 | **未 drop**（預設 caps） | false | 未設 | false | `render.mjs:407-416`（`:413`） |
| proxy（Traefik sidecar） | image 預設 | 未設 | **是** | drop ALL | false | 未設 | false | `render.mjs:246-262` |
| postgres | 999 | — | 否 | drop ALL | false | 未設 | false | `render.mjs:179` |
| rustfs | 10001 | — | 否 | drop ALL | false | 未設 | false | `render.mjs:220` |
| backup-export（portal image，常駐） | 1000（fsGroup） | 未設 | 否 | drop ALL | false | 未設 | false | `render.mjs:545-578` |
| backup CronJob | 1000 | 透過 runAsUser | **是** | drop ALL | false | **RuntimeDefault** | **自動掛載**（需要讀 Secrets） | `backup.mjs:100-152` |
| warm／plan／migration Job | image 預設 | 未設 | 否 | drop ALL | false | 未設 | false | `receive-release.sh:34,44,87` |
| Namespace PSS | `enforce: baseline`（不是 restricted） | | | | | | | `render.mjs:26`；正式 label 待確認 |

沒有 hostPath（PV 用 `local:` `/srv/hsulab-data/...`，`render.mjs:121`，各自綁定 PVC）；沒有 hostNetwork 或 privileged。`apps-gateway` 的 hostPort 80/443（`:483-484`）依 README 不是目前的部署路徑（正式環境待確認）。

### B1. Portal API 程序被入侵 ≈ 全面淪陷（IdP、NAS 管理員、GitHub 組織成員、備份解密）
- **分類**：程式碼已確認（Secret 傳遞方式與 egress）＋正式設定待查（Secret 實際內容）
- **嚴重度**：**嚴重**　**可信度**：高
- **位置**：`render.mjs:388`（`api` 用 `envFrom: portal-runtime`，**整份 Secret 都注入**）；`render.mjs:417-445` 另外為 inventory 列出 GitHub／Cloudflare key，但 api 透過 envFrom 已經拿到同一批 key，**sidecar 的隔離沒有降低 api 的權限**；`apps/api/src/lib/config.ts` 的 schema 列出 `OIDC_JWKS_JSON`、`OIDC_COOKIE_KEYS`、`OIDC_STORAGE_KEY`、`SAML_PRIVATE_KEY_PEM`、`MFA_ENCRYPTION_KEY`、`GATEWAY_CONFIG_SIGNING_KEY`、`GATEWAY_AGENT_TOKEN`、**`NAS_API_USERNAME/PASSWORD`**、`SYNC_GITHUB_PRIVATE_KEY_PEM`、`SYNC_CLOUDFLARE_TOKEN`、`GITHUB/DISCORD_CLIENT_SECRET`、`MAIL_WORKER_TOKEN`、`MAILBOX_SIGNING_JWK`、`WEB_PUSH_PRIVATE_KEY`、S3 key、`PROBE_SD_TOKEN`；`docs/NAS-DSM.md:7` 記載「approved dedicated `hsulab_portal_api` **administrator** connector」；Egress `render.mjs:657-661`（`10.70.0.46:5001`）、`:662`（Prometheus 9090）、`:674-684`（公網 :443）。
- **可達路徑與影響**：
  1. 用 OIDC signing key 偽造任意使用者的 ID token → 登入 Website（含管理員）與 DSM SSO（`hsulab-nas` client）。
  2. 用 NAS 管理員連線（DSM API `SYNO.Core.User`／`Group.Member`）建立管理員或修改帳號 → 讀取 NAS 上的 `/volume1/hsulab-backups/hsulab-production-recovery-keys-DO-NOT-DELETE/backup-decrypt.key`（README「Backup policy」段）→ **解密所有每日備份**，裡面含 `web-runtime`、`portal-runtime`、`tunnel-token`、`ghcr-pull-secret`、`backup-target` 與整個 namespace 設定（`backup.mjs:16-23`，HANDOFF 記錄「six named Secrets」）。
  3. 用 GitHub App（Members: write，`docs/PROVIDER-INVENTORY.md:31`）把攻擊者邀請進組織並加入 `administrator` team → 若該 team 對 repo 有 write 權限（正式設定待查），就能接上 A3 路徑：推送 workflow，把惡意 image 設為 `stable`，root receiver 自動部署，形成持久化。
  4. 用 `GATEWAY_CONFIG_SIGNING_KEY` 簽發 apps gateway 設定。在 `GATEWAY_ALLOW_ANY_UPSTREAM=true`（README 記載已核准）之下，`ALWAYS_BLOCKED`（`apps/api/src/features/app-routes/gateway-config.ts:94-114`）**沒有封鎖 PVE `10.70.1.10` 與 NAS `10.70.0.46`**，所以可以經 kube-system Traefik 把 `*.apps.hsulab.net` 導向 PVE 的 `:8006` 或 DSM 管理介面（正式環境待確認 agent 的部署狀態與模式）。
  5. 公網 443 的 egress 可用來外洩資料；Cloudflare inventory token 是唯讀（依文件）。
- **既有控制**：Pod 不掛 SA token；Portal DB／S3 只允許 portal 自己的 Pod 存取；NAS 連線使用私有 CA 並驗證主機名；GitHub App 只有 Members 權限，沒有 contents 權限。
- **建議修法**：
  - 按容器拆分 Secret：`api` 只拿它需要的 key；GitHub App PEM 與 Cloudflare token 只放 `inventory` 容器（拆成 `portal-inventory` Secret）。
  - 把 NAS 管理員連線移到獨立的 Deployment 或 worker，擁有自己的 NetworkPolicy，api 經內部佇列或 API 呼叫它，api 本身不持有 DSM 密碼；評估能否用權限更低的 DSM 帳號。
  - 把 recovery 私鑰從 NAS 線上目錄移到離線保存（README 已要求保留離線副本，但線上副本仍在 NAS 管理員可讀的位置）。
  - `ALWAYS_BLOCKED` 加入 `10.70.1.10/32`、`10.70.0.46/32`，以及其他管理網段。
  - OIDC／SAML 簽章金鑰改放 KMS 或 HSM（長期目標）。
- **Regression**：新增 `check-ingress.mjs` 類型的 render 測試，斷言 `api` 不得含 `envFrom: portal-runtime`、不得含 `SYNC_GITHUB_PRIVATE_KEY_PEM`／`NAS_API_PASSWORD`；gateway-config 單元測試斷言 `10.70.1.10` 與 `10.70.0.46` 會被拒絕。

### B2. Web 程序被入侵
- **分類**：程式碼已確認
- **嚴重度**：中高　**可信度**：高
- **位置**：`render.mjs:338,366`（`envFrom: web-runtime`，app 與 booking-expiry 都拿到）；web 原始碼使用的 key：`DATABASE_URL`、`WEBSITE_SESSION_SECRET`、`WEBSITE_OIDC_CLIENT_SECRET`、`S3_*`、`MAIL_WORKER_TOKEN`、`WEBSITE_TOKEN`（實際 Secret 內容屬正式環境待確認）；Egress `render.mjs:632-688`。
- **網路可達性**（依 NetworkPolicy，前提是 K3s 內建的 kube-router netpol 有啟用，正式環境待確認）：
  - 可以連：kube-dns；`web-postgres:5432`；`web-s3:9000`；**任何公網 IP 的 TCP 443**（`0.0.0.0/0` 排除 RFC1918），這包含校內公網段（例如 `140.116.x`，以及規劃中的 WAN `140.116.167.101`）。`100.64.0.0/10` 與 `169.254.0.0/16` 沒有排除（只限 443 埠）。
  - 不能連：Portal DB／S3（`portal-postgres` 的 ingress 只允許 `app=portal` 與 `backup-export`，`render.mjs:690-718`）；K8s API（`10.43.0.1` 與 `10.70.50.1:6443` 都在 10/8 內，而且沒有 token）；NAS `10.70.0.46`；PVE `10.70.1.10`。**已排除**（以 policy 為準）。
- **影響**：可偽造網站 session（`WEBSITE_SESSION_SECRET`）、修改網站全部資料與私有媒體；用 `WEBSITE_OIDC_CLIENT_SECRET` 冒充 Website client 對 Portal 發起授權（仍需要使用者登入）；以 mail Worker token 寄信（Resend 限 `hsulab.net`）；因為檔案可寫，能在 Pod 存活期間竄改程式碼，例如攔截登入流程。
- **建議**：`readOnlyRootFilesystem: true`（另以 emptyDir 提供 `/tmp`）、`runAsNonRoot: true`、`seccompProfile: RuntimeDefault`；runtime 階段的 `COPY` 不要 `--chown`，讓程式碼屬於 root、唯讀；egress 443 改成只允許必要目的地（Cloudflare、Resend、Portal 公網 IP），或經 egress proxy。
- **Regression**：render 測試斷言所有 app 容器都設有 `readOnlyRootFilesystem`、`runAsNonRoot`、`seccompProfile`；namespace 改成 `pod-security.kubernetes.io/enforce: restricted`，dashboard 改為 nginx-unprivileged 後再上線。

### B3. 應用程式的 DB 帳號就是該 PostgreSQL instance 的 superuser
- **分類**：程式碼已確認（建置腳本）＋正式設定待查（`DATABASE_URL` 實際使用的帳號）
- **嚴重度**：中　**可信度**：中高
- **位置**：`render.mjs:148-169`：`POSTGRES_USER=hsulab_web`／`hsulab_portal`，由 postgres image 建成 superuser。`backup-job.sh:12-18` 用同一個使用者做 `pg_dump`；`deploy/nas/infra.env.example` 只有一組 `WEB_DB_PASSWORD`／`PORTAL_DB_PASSWORD`，沒有分開的 runtime 角色。
- **共用與隔離**：Web 與 Portal **沒有共用 DB 使用者或 instance**（各自的 StatefulSet、PV 與密碼），已排除跨服務共用。但同一服務內 runtime、migration 與 backup 共用同一個 superuser。
- **影響**：應用程式被入侵後可用 `COPY ... TO/FROM PROGRAM` 在 postgres 容器（uid 999）內執行任意指令、改寫 PGDATA 留下後門，並繞過任何資料列或稽核層級的限制。postgres Pod 沒有 egress 規則（default-deny），橫向移動有限。
- **建議**：建立非 superuser 的 runtime 角色（只擁有 schema 的 DML 權限）、獨立的 migration 角色（DDL）與 backup 角色（`pg_read_all_data`）；`web-runtime` 的 `DATABASE_URL` 改用 runtime 角色。
- **Regression**：整合測試以 runtime 帳號執行 `SELECT rolsuper FROM pg_roles WHERE rolname=current_user`，結果必須是 false。

### B4. Dashboard（nginx）以 root 執行且未 drop capabilities，與 api 共用 Pod 網路
- **分類**：程式碼已確認
- **嚴重度**：低到中　**可信度**：高
- **位置**：`render.mjs:413`；portal `Dockerfile:32-35`（`nginx:1.28-alpine`，沒有 USER，tag 浮動）。
- **影響**：它只提供靜態檔案，被入侵的機率低；一旦被入侵，可透過 localhost 連到 api 的 3001／3002／3003 埠，並使用 Portal 的 egress（NAS:5001）。
- **建議**：改用 `nginxinc/nginx-unprivileged`（以 digest 釘選），監聽 8080，`drop ALL`，`readOnlyRootFilesystem`。

### B5. 常駐的 `backup-export` Deployment 用 Portal image，並持有兩個專案的 S3 key
- **分類**：程式碼已確認；是否仍在部署屬正式環境待確認
- **嚴重度**：低到中　**可信度**：中
- **位置**：`render.mjs:545-578`（`sec("WEB_S3_KEY"…)` 等四把 key 來自 `infra`），Pod label `app=backup-export` 被 web 與 portal 的 postgres、s3 ingress policy 允許（`render.mjs:701`）；egress 只到四個資料服務（`:850-872`）。
- **影響**：如果 Portal image 被供應鏈攻擊替換（A3），這個 Pod 也會執行惡意 image，取得 Web S3 key。不過它沒有對外 egress，外洩需要另一條管道。label 型的 policy 也表示任何能在 namespace 建立 `app=backup-export` Pod 的主體都能連到兩個 DB。
- **建議**：如果已被 CronJob 取代，就移除；或改用專用的最小 image，並以 `hsulab.net/task` 加上 SA 限定 policy。

### B6. 備份 Job 與 SA
- **分類**：程式碼已確認
- **嚴重度**：中（集中所有機密）　**可信度**：高
- **位置**：`backup.mjs:13-24`，SA 可 `get` 六個 Secret：`infra`、`web-runtime`、`portal-runtime`、`tunnel-token`、`ghcr-pull-secret`、`backup-target`；也能讀 namespace 內的 configmap、deploy、rbac、Flux 物件。沒有 write 權限（已確認）。NetworkPolicy 只允許 NAS:22、`10.43.0.1:443` 與 `10.70.50.1:6443`（`:58-71`），但 Job 同時帶有 `app=backup-export` label，所以也會符合 B5 的 policy（可連四個資料服務）。容器設定為 RO、non-root、`seccomp RuntimeDefault`，**是最好的一組設定**。NAS 端使用 forced-command 的 `receive-backup.sh`，以嚴格 regex 驗證，只能寫入，已排除注入。
- **影響**：backup image 一旦被替換，所有 Secret 都會被外洩到 NAS:22？forced command 只接受 `store`，所以無法直接外洩；但可以把內容寫進 CMS archive，另循其他路徑取出。風險取決於 backup image digest 的採用流程（人工審核）。
- **建議**：backup image 改用 digest 釘選的 base image（`node:24.20.0-bookworm-slim` 目前是 tag）；`bun install` 加 `--ignore-scripts`；把 transfer key 與 known_hosts 的變更納入審核。

### B7. Host 上的 systemd receiver 以 root 執行並持有 cluster-admin
- **分類**：程式碼已確認（unit 檔）；host 實際安裝狀態屬正式環境待確認
- **嚴重度**：中（目前主要風險是 A3 的「信任輸入」）　**可信度**：高
- **位置**：`hsulab-release.service:6-9`：沒有 `User=`，所以是 **root**；沒有 `NoNewPrivileges`、`ProtectSystem`、`ProtectHome`、`PrivateTmp`、`CapabilityBoundingSet`，只有 `UMask=0077`。`kubectl` 使用 root 的 kubeconfig（K3s admin）；`tunnel-route.sh:23-24` 從**另一個 namespace** 的 `cloudflare-tunnel-ingress-controller/cloudflare-api` 讀取 Cloudflare API token，該 token 能修改 Tunnel 設定（實際權限待確認）。`hsulab-backup@.service` 是舊版、依 README 已停用（正式環境待確認）。
- **信任的輸入**：只有 `<repo>-release` ConfigMap 的 data，經 Flux 從 GHCR `stable` 取得。已驗證格式（A9 已排除注入），但**沒有驗證來源**（A3）。
- **影響**：只要 A3 成立，任何 writer 都能讓這個 root 程序替他們做「備份、migration、換 image、改 Tunnel 路由」。程序本身不執行外部程式碼。
- **建議**：建立專用的系統使用者，搭配只具 `hsulab-production` 必要權限的 kubeconfig（Role：deployments patch/scale、jobs create/delete、configmaps annotate、pods get/logs），以及另一個只能讀 `cloudflare-api` 的 SA；加上 systemd hardening（`ProtectSystem=strict`、`ReadWritePaths=/opt/hsulab/state /opt/hsulab/config`、`NoNewPrivileges=yes`、`PrivateTmp=yes`）；在 receiver 內驗證 cosign 簽章（A3）。
- **Regression**：在 `check-receive.mjs` 增加 unit 檔斷言（`User=`、`NoNewPrivileges=yes`）與簽章拒絕案例。

### B8. NetworkPolicy 能否生效
- **分類**：正式環境待確認
- **嚴重度**：（前提條件）　**可信度**：—
- 所有的網路隔離都建立在 K3s 內建 netpol controller 有啟用（沒有 `--disable-network-policy`），而且正式環境已套用這些 policy 的前提上。README 明確要求「不要套用完整的初始 manifest」，所以正式環境的 policy 可能與 `render.mjs` 不一致。請用 `kubectl -n hsulab-production get netpol -o yaml` 與 render 結果比對，並從 web Pod 實測連 `portal-postgres:5432`、`10.70.0.46:5001`、`10.70.1.10:8006`、`10.43.0.1:443`，這四項都必須失敗（測試流量只在叢集內）。

---

## 已排除項目一覽
- Portal release 的 checkout ref 問題（全部都是 `refs/tags/`）。
- Workflow script injection、`pull_request_target`、fork PR 取得 secret、`persist-credentials`。
- 第三方 action 用浮動 tag（全部以 SHA 釘選）。
- receiver 或 poller 的命令注入、artifact 夾帶 manifest 或指令（受 RBAC 與 regex 限制）。
- Web 與 Portal 共用 DB 使用者或 instance；Web 連到 Portal DB、K8s API、NAS、PVE（依 policy，前提見 B8）。
- 應用 Pod 掛載 SA token、hostPath、privileged、hostNetwork。
- PR 快取污染 release 快取。
- 目前存在與 tag 同名的 branch（已查，沒有）。

## 建議優先順序
1. 確認並移除 NAS self-hosted runner（A6）；盤點 write collaborator 與 GHCR package 權限（A5）。
2. 在發佈端簽章，並在 Flux 與 receiver 驗證；加入降版保護（A3、A4）。
3. Web `image` job 改用 `refs/tags`；所有 job 綁定 verify 輸出的 SHA（A1、A2）。
4. 拆分 `portal-runtime`，把 NAS 管理員連線與 GitHub App PEM 移出 api，recovery 私鑰改為離線保存；gateway 封鎖 PVE 與 NAS（B1）。
5. 應用 DB 改用非 superuser 角色（B3）；Pod 補上 RO rootfs、seccomp、runAsNonRoot，nginx 改用非特權版本（B2、B4）。
6. receiver 降權與 systemd hardening（B7）；base image 改用 digest 釘選並導入 Dependabot（A7）。
