import assert from "node:assert/strict";
import {
  After,
  AfterAll,
  Before,
  BeforeAll,
  setDefaultTimeout,
} from "@cucumber/cucumber";
import { type Browser, chromium, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";

/** 各シナリオのステップが共有するブラウザのページ。 */
export type BrowserWorld = { page: Page };

setDefaultTimeout(30_000);

let server: ViteDevServer;
let browser: Browser;
let scenarioStarted = false;

BeforeAll(async () => {
  server = await createServer({
    server: { host: "127.0.0.1", port: 0, hmr: false },
  });

  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
});

Before<Partial<BrowserWorld>>(async function () {
  scenarioStarted = true;
  const serverUrl = server.resolvedUrls?.local[0];
  assert.ok(serverUrl, "Vite の接続先がありません");
  this.page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  this.page.setDefaultTimeout(15_000);
  await this.page.goto(serverUrl);
});

After<Partial<BrowserWorld>>(async function () {
  await this.page?.close();
});

AfterAll(async () => {
  await Promise.all([browser?.close(), server?.close()]);
  assert.ok(scenarioStarted, "実行対象のシナリオがありません");
});
