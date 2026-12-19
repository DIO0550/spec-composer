import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { evaluateInPage, withChrome, withChromeTab } from "./lib/storybook-browser.mjs";

const Execute = promisify(execFile);
const ParityScript = fileURLToPath(new URL("./visual-parity.mjs", import.meta.url));
const StoryId = "fixture--default";
const FrameSize = [1440, 900];
const PngSignature = Buffer.from("89504e470d0a1a0a", "hex");
const White = [255, 255, 255, 255];
const MenuBorder = [230, 230, 230, 255];
const MenuBorderSamples = [550, 595, 640].map((x) => ({ x, y: 235 }));

async function withComparisonFixture(check) {
  const root = await mkdtemp(join(tmpdir(), "visual-parity-browser-cases-"));
  try {
    const storybook = join(root, "storybook");
    const temporary = join(root, "temporary");
    await Promise.all([mkdir(storybook), mkdir(temporary)]);
    // 比較元もテスト用に作り、開発者の手元の見本に依存しない。
    await writeFile(join(root, "mock.html"), `<!doctype html><body style="margin:0">
      <main data-screen-label="Default" style="width:1440px;height:900px;background:white"></main>
      <main data-screen-label="Context menu" style="width:1440px;height:900px;background:#e6e6e6"></main>`);
    const story = { id: StoryId, title: "Fixture", name: "Default", type: "story" };
    await Promise.all([
      writeFile(join(storybook, "index.json"), JSON.stringify({ entries: { [StoryId]: story } })),
      writeFile(join(storybook, "iframe.html"), '<!doctype html><body class="sb-show-main"><main id="storybook-root">Fixture</main><script src="fixture.js"></script>'),
      writeFile(join(storybook, "fixture.js"), `globalThis.__STORYBOOK_PREVIEW__ = { currentRender: { id: ${JSON.stringify(StoryId)}, phase: "finished" } };`),
    ]);
    return await check({ root, storybook, temporary });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function compareFromCli({ root, storybook, temporary }, { screen, story = StoryId, out }) {
  const args = [ParityScript, "--design", screen, "--story", story, "--storybook-dir", storybook];
  const outputArgs = out === undefined ? [] : ["--out", out];
  return Execute(process.execPath, [...args, ...outputArgs], {
    env: { ...process.env, TMPDIR: temporary, SPEC_MOCK_DIR: root },
    timeout: 30_000,
  });
}

async function readCapture(result) {
  const { stdout } = await result;
  const { reportPath } = JSON.parse(stdout);
  const directory = dirname(reportPath);
  const images = await Promise.all(
    ["design.png", "story.png", "diff.png"].map((name) => readFile(join(directory, name))),
  );
  for (const image of images) {
    assert.deepEqual(image.subarray(0, PngSignature.length), PngSignature);
    assert.deepEqual([image.readUInt32BE(16), image.readUInt32BE(20)], FrameSize);
  }
  return images[0].toString("base64");
}

async function readPixels(png, samples) {
  const image = new Image();
  image.src = `data:image/png;base64,${png}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const drawing = canvas.getContext("2d");
  drawing.drawImage(image, 0, 0);
  return samples.map(({ x, y }) => Array.from(drawing.getImageData(x, y, 1, 1).data));
}

test("UI 案の Default と Context menu を同寸で撮り分け、選んだ枠にメニューが写る", async () => {
  await withComparisonFixture(async (fixture) => {
    const defaultCapture = await readCapture(compareFromCli(fixture, { screen: "Default" }));
    const contextCapture = await readCapture(compareFromCli(fixture, { screen: "Context menu" }));
    const hasMenuBorder = await withChrome((origin) => withChromeTab(origin, async (cdp) => {
      // 枠内のメニュー上辺を、文字や角のアンチエイリアスを避けて横に3点読む。
      // 同じ場所は Default では白いアートボードなので、寸法だけでなく撮影した枠を区別できる。
      const referencePixels = await evaluateInPage(cdp, readPixels, [defaultCapture, MenuBorderSamples]);
      const menuPixels = await evaluateInPage(cdp, readPixels, [contextCapture, MenuBorderSamples]);
      assert.deepEqual(referencePixels, MenuBorderSamples.map(() => White), "Default の同じ位置にメニュー上辺がない");
      assert.deepEqual(menuPixels, MenuBorderSamples.map(() => MenuBorder), "Context menu の上辺が撮影されている");
      return true;
    }));
    assert.equal(hasMenuBorder, true, JSON.stringify(hasMenuBorder));
  });
});

async function expectCliFailure(result, kind, surface) {
  await assert.rejects(result, (error) => {
    assert.equal(error.code, 1);
    const report = JSON.parse(error.stderr);
    assert.equal(report.kind, kind);
    assert.equal(report.surface, surface);
    return true;
  });
}

async function readAutomaticOutputNames(temporary) {
  return (await readdir(temporary)).filter((name) => name.startsWith("visual-parity-"));
}

test("未知の UI 案では自動出力用の一時領域を残さない", async () => {
  await withComparisonFixture(async (fixture) => {
    await expectCliFailure(compareFromCli(fixture, { screen: "Unknown" }), "unknown-design");
    assert.deepEqual(await readAutomaticOutputNames(fixture.temporary), []);
    const unavailableTemporary = { ...fixture, temporary: join(fixture.root, "unavailable") };
    await expectCliFailure(compareFromCli(unavailableTemporary, { screen: "Unknown" }), "unknown-design");
  });
});

test("story が存在せず途中で失敗しても自動出力を残さない", async () => {
  await withComparisonFixture(async (fixture) => {
    const chromeFile = join(fixture.temporary, ".com.google.Chrome.fixture");
    const chromeFileContents = "CLI の管理外";
    await writeFile(chromeFile, chromeFileContents);
    await expectCliFailure(compareFromCli(fixture, { screen: "Default", story: "missing--story" }), "capture-failed", "story");
    assert.deepEqual(await readAutomaticOutputNames(fixture.temporary), []);
    assert.equal(await readFile(chromeFile, "utf8"), chromeFileContents);
  });
});

test("story が存在せず途中で失敗したら明示出力先に撮影済み画像を残す", async () => {
  await withComparisonFixture(async (fixture) => {
    const out = join(fixture.root, "explicit-output");
    await expectCliFailure(compareFromCli(fixture, { screen: "Default", story: "missing--story", out }), "capture-failed", "story");
    assert.deepEqual(await readdir(out), ["design.png"]);
  });
});
