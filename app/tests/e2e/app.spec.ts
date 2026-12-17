import { expect, test, type Page } from "@playwright/test";

const PHOTO = "tests/fixtures/lt-photo.jpg";
const WELCOME_FLAG = "lt-share:welcome-seen";

type ShareMode = "ok" | "abort" | "fail" | "hang" | "none";
type SharedCall = {
  text: string | null;
  files: Array<{ name: string; type: string; size: number }>;
  // Was navigator.share() called in the same task as the tap, while the tap's user activation was live?
  sameTask: boolean;
  activation: boolean | null;
};

// Headless Chromium has no share sheet. Stub navigator.share/canShare and record the calls.
// "none" simulates a browser without file sharing (the download fallback); "hang" a
// WebView whose share() never settles.
async function stubShare(page: Page, mode: ShareMode) {
  await page.addInitScript((mode) => {
    const w = window as unknown as { __shared: unknown[] };
    w.__shared = [];
    if (mode === "none") {
      Object.defineProperty(navigator, "canShare", { value: undefined, configurable: true });
      Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
      return;
    }
    let inClickTask = false;
    document.addEventListener(
      "click",
      () => {
        inClickTask = true;
        setTimeout(() => {
          inClickTask = false;
        }, 0);
      },
      true,
    );
    Object.defineProperty(navigator, "canShare", {
      configurable: true,
      value: (data?: ShareData) => Array.isArray(data?.files) && (data?.files?.length ?? 0) > 0,
    });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: (data: ShareData) => {
        w.__shared.push({
          text: data.text ?? null,
          files: (data.files ?? []).map((f) => ({ name: f.name, type: f.type, size: f.size })),
          sameTask: inClickTask,
          activation: navigator.userActivation?.isActive ?? null,
        });
        if (mode === "hang") return new Promise<void>(() => {});
        if (mode === "abort") return Promise.reject(new DOMException("cancelled", "AbortError"));
        if (mode === "fail") return Promise.reject(new DOMException("denied", "NotAllowedError"));
        return Promise.resolve();
      },
    });
  }, mode);
}

async function sharedCalls(page: Page): Promise<SharedCall[]> {
  return page.evaluate(() => (window as unknown as { __shared: SharedCall[] }).__shared);
}

async function open(page: Page, mode: ShareMode = "ok", { welcome = false } = {}) {
  await stubShare(page, mode);
  if (!welcome) {
    await page.addInitScript((key) => localStorage.setItem(key, "1"), WELCOME_FLAG);
  }
  await page.goto("/");
}

async function addTag(page: Page, text: string) {
  const input = page.getByLabel("ハッシュタグを追加");
  await input.fill(text);
  await input.press("Enter");
}

async function pickPhoto(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer } = PHOTO) {
  await page.getByTestId("pick-photo").setInputFiles(file);
}

// Keys of an object store in the app's IndexedDB (to check what is really on disk).
const bodyBox = (page: Page) => page.getByRole("textbox", { name: "投稿文", exact: true });
const saveButton = (page: Page) => page.getByRole("button", { name: "端末に保存", exact: true });
async function recordPhoto(page: Page) {
  await pickPhoto(page);
  await expect(page.getByRole("img", { name: "記録した写真" })).toBeVisible();
}

async function openLibrary(page: Page) {
  const opened = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "写真・動画を選ぶ", exact: true }).click();
  const chooser = await opened;
  expect(await chooser.element().getAttribute("data-testid")).toBe("pick-library");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  return chooser;
}

test("main flow: record, optionally save, post to X, move on, and revisit the draft within the page", async ({
  page,
  context,
}) => {
  // Never reach the real X in tests; the popup gets a stub page.
  await context.route("https://x.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>X stub</title>" }),
  );
  await open(page);

  await expect(page.getByRole("heading", { name: "LT Share", level: 1, exact: true })).toBeVisible();
  await expect(page.getByText("1本目の投稿案")).toBeVisible();
  // Before explicit preparation, the composer must not claim an AI result.
  await expect(page.getByText(/ChatGPT|AIで生成/)).toHaveCount(0);

  // ① hashtags: several tags, normalization and case-insensitive de-duplication
  await addTag(page, "TechLTNight");
  await addTag(page, "＃Rust");
  await addTag(page, "#rust");
  await expect(page.locator(".tag-chip")).toHaveText(["#TechLTNight", "#Rust"]);

  // ② import the photo into the app
  await pickPhoto(page);
  await expect(page.getByRole("img", { name: "記録した写真" })).toBeVisible();

  // ③ optionally export the original through the share sheet
  await saveButton(page).click();
  const [first] = await sharedCalls(page);
  expect(first?.files).toHaveLength(1);
  expect(first?.files[0]).toMatchObject({ name: "lt-photo.jpg", type: "image/jpeg" });
  expect(first?.text).toBeNull();

  // ④ post text + developer toggle
  const body = "RustでCLIを作るLT。clapで引数処理を書き、cargo-distで配布まで自動化する流れを紹介。";
  await bodyBox(page).fill(body);
  const developer = page.getByRole("switch", { name: "開発者をポストに含める" });
  await expect(developer).toHaveAttribute("aria-checked", "false");
  await developer.click();
  await expect(developer).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText(/^X換算 \d+ \/ 280$/)).toBeVisible();

  // ポスト確認
  await page.getByRole("button", { name: "ポスト確認" }).click();
  const sheet = page.getByRole("dialog", { name: "ポスト確認" });
  await expect(sheet).toBeVisible();
  const expectedText = `${body}\n\n開発者：\n\n#TechLTNight #Rust`;
  await expect(sheet.getByLabel("Xに渡す本文")).toHaveText(expectedText);

  const xLink = sheet.getByRole("link", { name: "本文だけでXを開く", exact: true, includeHidden: true });
  await expect(xLink).not.toHaveClass(/\bprimary-button\b/);
  const href = await xLink.getAttribute("href");
  expect(href).toBe(`https://x.com/intent/post?text=${encodeURIComponent(expectedText)}`);
  expect(href).toContain(encodeURIComponent("#TechLTNight"));
  expect(href).toContain(encodeURIComponent("開発者："));
  await expect(xLink).toHaveAttribute("target", "_blank");
  await expect(xLink).toHaveAttribute("rel", /noopener/);

  // The primary action shares the original photo and composed text (the user picks X).
  const photoHandoff = sheet.getByRole("button", { name: "写真と本文をXへ", exact: true });
  await expect(photoHandoff).toHaveClass(/\bprimary-button\b/);
  await photoHandoff.click();
  await expect.poll(async () => (await sharedCalls(page)).length).toBe(2);
  const second = (await sharedCalls(page))[1];
  expect(second?.text).toBe(expectedText);
  expect(second?.files).toEqual(first?.files);
  expect(second?.sameTask).toBe(true);
  expect(second?.activation).toBe(true);

  // The real anchor opens X in a new tab and marks the draft as opened (never as posted)
  await sheet.locator("summary").filter({ hasText: "共有できない場合" }).click();
  const popup = page.waitForEvent("popup");
  await xLink.click();
  await (await popup).close();
  await expect(sheet.getByText("Xへの移動を開始しました", { exact: false })).toBeVisible();
  await expect(page.getByText("投稿済み")).toHaveCount(0);
  await sheet.getByRole("button", { name: "閉じる" }).click();
  await expect(sheet).toHaveCount(0);

  // 次の投稿へ: tags and developer preference stay; text and media reset
  await page.getByRole("button", { name: "次の投稿へ" }).click();
  await expect(page.getByText("前の投稿案はこのページの下書きにあります", { exact: false })).toBeVisible();
  await expect(page.getByText("2本目の投稿案")).toBeVisible();
  await expect(page.locator(".tag-chip")).toHaveCount(2);
  await expect(bodyBox(page)).toHaveValue("");
  await expect(page.getByRole("img", { name: "記録した写真" })).toHaveCount(0);
  await expect(page.getByText("LTのスライドや様子を記録")).toBeVisible();
  await expect(page.getByRole("switch", { name: "開発者をポストに含める" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("button", { name: /下書き 1/ })).toBeVisible();

  await developer.click();
  await addTag(page, "NextOnly");
  await expect(page.locator(".tag-chip")).toHaveCount(3);
  await expect(developer).toHaveAttribute("aria-checked", "false");
  await page.getByRole("button", { name: /下書き 1/ }).click();

  const row = page.getByTestId("draft-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("1本目");
  await expect(row).toContainText("共有先に渡しました");
  await expect(row).toContainText("RustでCLIを作るLT。");
  await expect(row).toContainText("#TechLTNight #Rust");
  const thumb = row.locator("img");
  await expect(thumb).toBeVisible();
  expect(await thumb.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(page.getByText("X上で修正した内容や、投稿したかどうかは、ここには反映されません。").first()).toBeVisible();

  // Detail: media, text, and a second post check
  await row.click();
  await expect(page.getByRole("img", { name: "記録した写真" })).toBeVisible();
  await expect(bodyBox(page)).toHaveValue(body);
  await page.getByRole("button", { name: "もう一度ポスト確認" }).click();
  await expect(page.getByRole("dialog", { name: "ポスト確認" }).getByRole("link", { name: "本文だけでXを開く", exact: true, includeHidden: true })).toHaveAttribute(
    "href",
    `https://x.com/intent/post?text=${encodeURIComponent(expectedText)}`,
  );
});

test("a dismissed share sheet preserves the photo and permits the next draft", async ({ page }) => {
  await open(page, "abort");
  await recordPhoto(page);
  await bodyBox(page).fill("cancelled export");
  await saveButton(page).click();
  await expect(saveButton(page)).toBeEnabled();
  expect(await sharedCalls(page)).toHaveLength(1);
  await expect(bodyBox(page)).toHaveValue("cancelled export");
  await expect(page.getByRole("img", { name: "記録した写真" })).toBeVisible();
  await page.getByRole("button", { name: "次の投稿へ" }).click();
  await expect(page.getByText("2本目の投稿案")).toBeVisible();
});

test("without file sharing the original downloads and the draft can move on", async ({ page }) => {
  await open(page, "none");
  await recordPhoto(page);
  const download = page.waitForEvent("download");
  await saveButton(page).click();
  expect((await download).suggestedFilename()).toBe("lt-photo.jpg");
  await page.getByRole("button", { name: "次の投稿へ" }).click();
  await expect(page.getByText("2本目の投稿案")).toBeVisible();
});

test("a share call that never settles does not leave the save stuck (page visible again)", async ({ page }) => {
  await open(page, "hang");
  await pickPhoto(page);
  await saveButton(page).click();
  await expect(saveButton(page)).toBeDisabled();
  expect(await sharedCalls(page)).toHaveLength(1);

  // The user comes back to the page; the share promise never settled.
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(saveButton(page)).toBeEnabled({ timeout: 5000 });
  await page.getByRole("button", { name: "次の投稿へ" }).click();
  await expect(page.getByText("2本目の投稿案")).toBeVisible();
});

test("a share call that never settles is given up after a timeout", async ({ page }) => {
  await page.clock.install();
  await open(page, "hang");
  await pickPhoto(page);
  await saveButton(page).click();
  await expect(saveButton(page)).toBeDisabled();
  expect(await sharedCalls(page)).toHaveLength(1);

  await page.clock.fastForward(61_000);
  await expect(saveButton(page)).toBeEnabled();
});

test("a failing share shows a failure with retry and a download fallback", async ({ page }) => {
  await open(page, "fail");
  await pickPhoto(page);
  await saveButton(page).click();

  await expect(page.getByText("保存操作を開けませんでした。投稿の準備は続けられます。")).toBeVisible();
  await expect(saveButton(page)).toBeEnabled();
  await saveButton(page).click();
  await expect.poll(async () => (await sharedCalls(page)).length).toBe(2);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "ダウンロードで保存" }).click();
  expect((await download).suggestedFilename()).toBe("lt-photo.jpg");
  await page.getByRole("button", { name: "次の投稿へ" }).click();
  await expect(page.getByText("2本目の投稿案")).toBeVisible();
});

test("failed optional export still permits archiving the original", async ({ page }) => {
  await open(page, "fail");
  await recordPhoto(page);
  await saveButton(page).click();
  await expect(page.getByRole("button", { name: "ダウンロードで保存" })).toBeVisible();
  await page.getByRole("button", { name: "次の投稿へ" }).click();
  await expect(page.getByText("2本目の投稿案")).toBeVisible();
  await page.getByRole("button", { name: /下書き 1/ }).click();
  await expect(page.getByTestId("draft-row").locator("img")).toBeVisible();
});

test("次の投稿へ refuses only an empty draft and accepts an unexported photo", async ({ page }) => {
  await open(page);
  const next = page.getByRole("button", { name: "次の投稿へ" });
  await next.click();
  await expect(page.getByText("まだ記録も投稿文もありません", { exact: false })).toBeVisible();
  await expect(page.getByText("2本目の投稿案")).toHaveCount(0);
  await recordPhoto(page);
  await next.click();
  await expect(page.getByText("2本目の投稿案")).toBeVisible();
  expect(await sharedCalls(page)).toHaveLength(0);
});

test("library replacement archives the old original and keeps both blobs", async ({ page }) => {
  await open(page);
  await recordPhoto(page);
  const chooser = await openLibrary(page);
  await chooser.setFiles(PHOTO);
  await page.getByRole("button", { name: /下書き 1/ }).click();
  await page.getByTestId("draft-row").click();
  await expect(page.getByRole("img", { name: "記録した写真" })).toBeVisible();
});

test("library picker opens from the tap and cancellation preserves the existing draft", async ({ page }) => {
  let nativeDialogs = 0;
  page.on("dialog", dialog => { nativeDialogs++; void dialog.dismiss(); });
  await open(page);
  await recordPhoto(page);
  await bodyBox(page).fill("keep this draft");
  await addTag(page, "Keep");
  const image = page.getByRole("img", { name: "記録した写真" });
  const previousUrl = await image.getAttribute("src");
  await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>('[data-testid="pick-library"]')!;
    input.addEventListener("click", () => {
      (window as unknown as { pickerActivation: boolean }).pickerActivation = navigator.userActivation.isActive;
    });
  });
  await (await openLibrary(page)).setFiles([]);
  expect(await page.evaluate(() => (window as unknown as { pickerActivation: boolean }).pickerActivation)).toBe(true);
  await expect(bodyBox(page)).toHaveValue("keep this draft");
  await expect(page.locator(".tag-chip")).toHaveText(["#Keep"]);
  await expect(image).toHaveAttribute("src", previousUrl!);
  expect(nativeDialogs).toBe(0);
});

test("legacy video input accepts a video and optional export shares the original", async ({ page }) => {
  await open(page);
  await page.getByRole("radio", { name: "動画" }).click();
  await page
    .getByTestId("pick-video")
    .setInputFiles({ name: "talk.mp4", mimeType: "video/mp4", buffer: Buffer.from("not-a-real-video") });

  await expect(page.locator(".media-frame video")).toBeVisible();
  await saveButton(page).click();
  const [call] = await sharedCalls(page);
  expect(call?.files[0]).toMatchObject({ name: "talk.mp4", type: "video/mp4" });
});

test("over the X limit the post cannot be handed to X", async ({ page }) => {
  await open(page);
  await addTag(page, "TechLTNight");
  await bodyBox(page).fill("あ".repeat(150)); // 300 weighted characters
  await expect(page.getByText("Xの上限を超えています", { exact: false })).toBeVisible();

  await page.getByRole("button", { name: "ポスト確認" }).click();
  const sheet = page.getByRole("dialog", { name: "ポスト確認" });
  await expect(sheet.getByRole("link", { name: /Xで開く/ })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: /Xで開く/ })).toBeDisabled();
});

test("the first-run notice is shown once and can be reopened", async ({ page }) => {
  await open(page, "ok", { welcome: true });

  await expect(page.getByRole("heading", { name: "データの扱い" })).toBeVisible();
  await expect(page.getByText("このページを開いている間だけ", { exact: false })).toBeVisible();
  await expect(page.getByText("をCloudflareへ送ります", { exact: false })).toBeVisible();
  await expect(page.getByText(/一切.*送信されない/)).toHaveCount(0);

  await page.getByRole("button", { name: "はじめる" }).click();
  await expect(page.getByText("1本目の投稿案")).toBeVisible();

  await page.reload();
  await expect(page.getByText("1本目の投稿案")).toBeVisible();

  await page.getByRole("button", { name: /下書き/ }).click();
  await page.getByRole("button", { name: "使い方とデータの扱い" }).click();
  await expect(page.getByRole("heading", { name: "データの扱い" })).toBeVisible();
  await page.getByRole("button", { name: "閉じる" }).click();
  await expect(page.getByRole("heading", { name: "下書き" })).toBeVisible();
});

test("the phone's back button moves between screens", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: /下書き/ }).click();
  await expect(page.getByRole("heading", { name: "下書き" })).toBeVisible();

  await page.goBack();
  await expect(page.getByText("1本目の投稿案")).toBeVisible();

  await bodyBox(page).fill("本文");
  await page.getByRole("button", { name: "ポスト確認" }).click();
  const sheet = page.getByRole("dialog", { name: "ポスト確認" });
  await expect(sheet).toBeVisible();
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText("1本目の投稿案")).toBeVisible();
});

test("unavailable storage has no persistent warning and keeps working in memory", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", { value: undefined, configurable: true });
  });
  await open(page);

  await bodyBox(page).fill("入力は続けられる");
  await expect(page.getByRole("alert").filter({ hasText: "このブラウザでは端末内への保存を使えません" })).toHaveCount(0);
  await expect(bodyBox(page)).toHaveValue("入力は続けられる");
  await page.getByRole("button", { name: "ポスト確認" }).click();
  await expect(page.getByRole("dialog", { name: "ポスト確認" }).getByRole("link", { name: /Xで開く/ })).toBeVisible();
});

for (const mobile of [
  { name: "iPhone", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1", prefix: "twitter://post?message=" },
  { name: "Android", userAgent: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36", prefix: "intent://post?message=" },
]) {
  test.describe(`${mobile.name} X app hand-off`, () => {
    test.use({ userAgent: mobile.userAgent });
    test("uses an app link from the tap and leaves explicit alternatives", async ({ page }) => {
      await open(page);
      const text = "AI開発のLT。\n#test & @example";
      await bodyBox(page).fill(text);
      await addTag(page, "#LT");
      const expected = `${text}\n\n#LT`;
      await page.getByRole("button", { name: "ポスト確認", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: "ポスト確認" });
      const appLink = sheet.getByRole("link", { name: "Xアプリで開く", exact: true });
      const href = await appLink.getAttribute("href");
      expect(href).toContain(mobile.prefix + encodeURIComponent(expected));
      await expect(appLink).toHaveAttribute("target", "_self");
      await expect(sheet.getByRole("link", { name: "ブラウザ版で開く", exact: true })).toHaveAttribute("href", `https://x.com/intent/post?text=${encodeURIComponent(expected)}`);
      await expect(sheet.getByRole("button", { name: "本文をコピー", exact: true })).toBeVisible();
      await expect(sheet.getByText("Xの投稿画面を開きました", { exact: false })).toHaveCount(0);
      await page.screenshot({ path: `test-results/${mobile.name}-handoff.png`, animations: "disabled" });
      // Suppress only the browser's external-protocol navigation. React's real
      // click handler still runs; no test claims that an OS app was launched.
      await page.evaluate(() => document.addEventListener("click", (event) => {
        const link = (event.target as Element | null)?.closest("a");
        if (link && /^(twitter|intent):/.test(link.href)) event.preventDefault();
      }));
      await appLink.click();
      await expect(sheet.getByText("Xへの移動を開始しました", { exact: false })).toBeVisible();
      await expect(sheet.getByRole("button", { name: "本文をコピー", exact: true })).toBeEnabled();
      await sheet.getByRole("button", { name: "閉じる", exact: true }).click();
      await expect(bodyBox(page)).toHaveValue(text);
      await expect(page.locator(".tag-chip")).toHaveText("#LT");
      await page.getByRole("button", { name: "次の投稿へ", exact: true }).click();
      await page.getByRole("button", { name: /下書き 1/ }).click();
      await expect(page.getByTestId("draft-row")).toContainText("Xを開く操作済み");
    });
  });
}

for (const allowed of [true, false]) {
  test(`copy post text ${allowed ? "succeeds" : "reports denied permission without losing the draft"}`, async ({ page }) => {
    await page.addInitScript((allowed) => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        writeText: (text: string) => {
          if (!allowed) return Promise.reject(new DOMException("denied", "NotAllowedError"));
          (window as unknown as { __copied: string }).__copied = text;
          return Promise.resolve();
        },
      }});
    }, allowed);
    await open(page);
    await bodyBox(page).fill("コピーするLTの本文");
    await addTag(page, "#テスト");
    await page.getByRole("button", { name: "ポスト確認", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "ポスト確認" });
    await sheet.getByRole("button", { name: "本文をコピー", exact: true }).click();
    if (allowed) {
      await expect(page.getByText("本文をコピーしました", { exact: true })).toBeVisible();
      expect(await page.evaluate(() => (window as unknown as { __copied: string }).__copied)).toBe("コピーするLTの本文\n\n#テスト");
    } else {
      await expect(page.getByText("コピーできませんでした。上の本文を長押ししてコピーしてください", { exact: true })).toBeVisible();
      await expect(page.getByText("本文をコピーしました", { exact: true })).toHaveCount(0);
    }
    await sheet.getByRole("button", { name: "閉じる", exact: true }).click();
    await expect(bodyBox(page)).toHaveValue("コピーするLTの本文");
    await expect(page.getByText("投稿済み", { exact: true })).toHaveCount(0);
  });
}
