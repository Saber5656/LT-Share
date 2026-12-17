# LT Share: web app (v1)

A mobile-first web app for lightning-talk attendees: set the event hashtags once, record a photo or video of the talk, write the post, and hand it to X. The hashtags carry over to the next talk.

The UI is built with Vite + React 19 + TypeScript and served by the existing Sites Worker. The current page holds the drafts and files in memory. Reloading, closing or losing the page clears them. Optional AI summaries send one reduced JPEG through Sites to Cloudflare Workers AI. No model download, end-user API key or server database is required. Requirements: [`../docs/requirements.md`](../docs/requirements.md). Screen design: [`../docs/DESIGN.md`](../docs/DESIGN.md). The clickable mock in [`../mock/`](../mock/) is the approved visual reference.

## Run, test, build

Requires Node.js 22.18 or later.

```bash
cd app
npm ci
npm run dev           # local dev server
npm run typecheck     # tsc --noEmit (strict)
npm run test:unit     # node --test with TypeScript type stripping
npm run build         # static site in dist/
npm run preview       # serve dist/ locally
```

End-to-end tests (Playwright, Chromium, 390x844 mobile viewport) build the app and serve it on a free port:

```bash
npx playwright install chromium   # once
LT_E2E_PORT=4391 npm run test:e2e
```

`LT_E2E_PORT` defaults to 4391. The server is never reused between runs.

### Hosting

- The app is a static build: `npm run build` writes everything to `dist/`, and every asset URL is relative (`base: "./"` in `vite.config.ts`), so it does not depend on the URL it is served from.
- `.openai/hosting.json` preserves the existing Site ID. `npm run build:worker` packages the UI in `dist/server/index.js` for Sites. The Site remains **private** (owner only). The phone downloads only the web app. The separate Cloudflare Worker uses an AI binding; model weights are managed by Cloudflare.
- **Check on a real device after publishing.** The following cannot be verified headlessly and must be tried on an iPhone (Safari) and an Android phone (Chrome), ideally also inside the X app's in-app browser: previews of photos and videos from the current draft (`blob:` URLs), the share sheet ("画像を保存" / "ビデオを保存" into the photo library), and the hand-off to X using the primary "写真/動画と本文をXへ" button and selecting X in the OS share sheet.

## How it behaves

- **Record (FR-02):** `CameraCapture` opens a live `getUserMedia` preview; photos are taken from the preview and videos are recorded with `MediaRecorder`. The user can also choose a photo or video from the library. Closing, cancelling, or losing permission leaves the existing draft unchanged. Replacing a file moves the previous version and its text to a temporary draft. A dark preview offers a restart. On interrupted recording, a playable partial clip can be accepted or discarded. Partial clips need an explicit request for AI.
- **Save to device (FR-03):** browsers cannot write to the photo library silently. "端末に保存" opens the share sheet (iOS offers "画像を保存" / "ビデオを保存") when the browser can share files, otherwise it starts a download. The app records that the save operation was handed off or failed, but does not require a user confirmation or treat the hand-off as proof that the file reached the photo library. A dismissed share sheet changes nothing; an error shows a retry and a download fallback.
- **Post text (FR-05/06):** server-side photo summary (automatic by default, switchable off) plus an editable textarea with the X weighted counter (`X換算 n / 280`). See the server AI section below.
- **Developer label (FR-07):** "開発者：" is appended only while the toggle is on. It precedes the final hashtag line. Both settings carry forward within the page.
- **ポスト確認 (FR-08/09):** shows the full text and media preview. With media, the primary "写真/動画と本文をXへ" button shares the original File and final text together, synchronously from the tap; the user selects X in the OS share sheet. While the File is loading, missing, or unsupported, this button stays disabled. Cancellation/errors retain both inputs; a stuck share becomes retryable. The October 20 iPhone result was user-reported as showing both text and photo in X's confirmation screen, but Web Share still provides no app-verifiable receipt and does not prove posting completion. Text-only opening remains an explicitly labelled alternative. Without media, the existing text link remains primary. On iPhone/iPad, "Xアプリで開く" requests the native composer using the `twitter:` scheme; Android uses a package-targeted Chrome Intent with a web fallback. Desktop keeps the HTTPS composer. App-link support must be verified on the target phone and X version. Mobile users can explicitly select "ブラウザ版で開く" or copy the full post text. No timer redirects the user after a launch attempt. Sharing is disabled over the X limit. Browser and app links record "Xを開く操作済み". A successful media hand-off records "共有先に渡しました".
- **次の投稿へ (FR-10)** keeps a temporary draft and starts a blank post with the same tags and developer preference. After opening X or handing off to a share target, **完了して次へ** drops the current draft and file instead. Only a user action completes the draft. A cancelled share leaves it intact.
- **下書き (FR-11)** lets users edit, generate, share and delete individual drafts. The list shows eight at first, attachment size and a bulk delete action. Clearing the list leaves the active post and device originals intact. No X result is synchronized.
- **Data lifetime** is one document, including navigation within it. Each tab is independent. There is no database read, write or restoration. Under 下書き, an optional, confirmed cleanup calls only `deleteDatabase("lt-share")` to remove data from older versions on the current origin. It leaves other databases and preferences alone. The welcome flag and automatic-summary preference use localStorage when available. An app restart never resumes an upload.
- **AI and editing** use a sequential queue tied to each draft and file. An existing body is protected by a preview with accept and undo. A 429 pauses automatic uploads. Only a successful explicit retry resumes them on that page. Editing and sharing can continue manually.

## Code map

| Path | Contents |
| --- | --- |
| `src/lib/draft.ts` | Draft state and reducer, hashtag parsing, post composition, X weighted length |
| `src/lib/deviceShare.ts` | Share-sheet / download helper and media-with-text share |
| `src/lib/xIntent.ts` | `buildXIntentUrl` |
| `src/lib/saveFlow.ts`, `settle.ts` | The tap-synchronous "端末に保存" start and the escape for a share call that never settles |
| `src/lib/ai.ts`, `generation.ts` | `AiProvider` interface and the generation runner; same-origin HTTP provider |
| `src/app/` | Controller hook, context, in-app navigation (History API) |
| `src/screens/`, `src/components/` | UI |
| `tests/unit/` | Unit tests (reducer, sharing, AI request and video preparation) |
| `tests/e2e/` | Playwright main-flow and failure-path tests |

## Not implemented / open

- **Cloudflare connection and real-inference verification depend on deployment.** See the current verification record. This implementation does not consume the visitor’s ChatGPT subscription usage.
- Memory pressure with many large videos on real phones. Deleting temporary drafts releases their file references.
- Not verified on real devices: the iOS/Android share sheet, "画像を保存" into the photo library, the X app hand-off, and playback of interrupted video on iOS Safari.

## Server AI (2026-12-18)

写真を選ぶと同じ画面で投稿文を自動生成します。自動生成はOFFにでき、生成中も本文編集・中止ができます。途中の手入力・全消去、写真の交換は遅れた生成結果で上書きしません。動画は約5秒間隔を目安に全体から最大12場面を選び、暗転を除いて1枚に合成します。区間内の変化も調べます。音声は要約しません。

`browser → Sites /api/summary → authenticated Cloudflare Worker → Workers AI`

- 固定の画像対応モデル `@cf/qwen/qwen3.8-27b`。日本語約100文字、出力最大700トークン。新しい上流Workerではタグ等の余白に応じて20〜100文字を指定し、各層で応答を検証します。上流の段階的更新中は旧版の最大140文字を明示的に識別して受け取り、Xの文字数超過は投稿前に止めます。写真を縮小して送り、本文、入力したタグ、開発者設定は要約リクエストに含めません。画像に写った情報は送信されます。
- Sitesは利用者の認証・同一オリジン・実ボディサイズを検査。Cloudflareにはサーバー間専用の秘密値で接続します。Cloudflare側でも画像形式・サイズ・秘密値を検査します。
- データベース、画像保存先、AI Gateway、プロンプトログを作りません。写真送信先を画面に明示します。
- Workers **Free**アカウントでのみ無料枠利用を有効にする運用です。1日10,000 Neuronsはアカウント全体で共有します。超過時は生成停止、再試行・有料化・別モデルへの切替を自動実行しません。Paidアカウントでは超過課金されるため、単に確認フラグを立ててはいけません。
- 中止は画面の待機とHTTPリクエストを止めます。受理済みのサーバー推論が完了する場合があります。
- 詳細な配置手順・検証状態は [server-ai-cloudflare.md](../docs/server-ai-cloudflare.md)。

```sh
npm run test:unit
npm run test:server
npm run test:e2e
npm run build:worker
npx wrangler deploy --dry-run --config cloudflare/wrangler.jsonc
```

通常の`npm run dev`/`preview`は静的フロントのみでAI未接続です。E2Eのサーバー応答はテスト用です。実モデルの成功と混同しません。


## December 5 release candidate

See [the release test plan](../docs/release/test-plan-20261205.md), [AI architecture decision](../docs/release/ai-design-20261205.md) and [corrected documentation mismatches](../docs/documentation-mismatches-20261205.md). Server failures now distinguish unreadable input, authentication, timeout and connection failures. User cancellation is neutral. The new per-post character budget uses an explicit upstream capability marker, preserving compatibility until the Cloudflare service is redeployed.

GitHub Actions runs type checks, unit/server/browser tests, a Worker build and dependency audit (including build tools). For a local machine without Playwright's downloaded browser, `LT_E2E_CHANNEL=chrome` runs the same suite in a separate installed-Chrome test profile; it does not use the person's browsing profile.
