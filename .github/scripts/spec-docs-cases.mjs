import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { test } from "node:test";
import { parse, parseDocument } from "yaml";

const documents = ["README.md", "SPEC.md", "docs/acceptance.md", "docs/authoring.md", "docs/format.md", "docs/development.md"];
const read = (path) => readFileSync(path, "utf8");

for (const path of documents) {
  test(path + " のリンクと YAML 構文", () => {
    const text = read(path);
    for (const [, url] of text.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
      if (!url.startsWith("https://")) {
        assert.ok(existsSync(join(dirname(path), url)), path + " → " + url);
      }
    }
    for (const [, code] of text.matchAll(/^```ya?ml\n([\s\S]*?)^```/gm)) {
      parse(code);
    }
  });
}

function checkExampleVersion(path, doc) {
  if (path !== "index.yaml") {
    assert.equal(doc.has("schemaVersion"), false, path + " に schemaVersion を繰り返さない");
    return;
  }
  // 1.0 や 1e0 も数値の 1 に変換されるため、新規作成例では元の表記も確かめる。
  const version = doc.get("schemaVersion", true);
  assert.equal(version?.value, 1);
  assert.equal(version.type, "PLAIN");
  assert.equal(version.source, "1");
}

function checkExample(files, count) {
  const root = files.get("index.yaml");
  const ids = new Set();
  const visited = new Set();
  function visit(path) {
    const node = files.get(path);
    assert.ok(node, "参照先がない " + path);
    assert.ok(!visited.has(path), "目次の循環または重複 " + path);
    visited.add(path);
    const children = node.books ?? node.sections ?? node.sheets;
    if (children) {
      children.forEach(({src}) => visit(posix.join(posix.dirname(path), src)));
      return;
    }
    assert.ok(node.id && !ids.has(node.id), "節 ID の未指定または重複 " + path);
    ids.add(node.id);
  }
  visit("index.yaml");
  assert.equal(visited.size, files.size);
  assert.equal(ids.size, count);
  assert.ok(ids.has(root.initial));
  for (const sheet of files.values()) {
    const links = sheet.blocks?.filter((block) => block.type === "links") ?? [];
    links.flatMap((block) => block.sheets).forEach((id) => assert.ok(ids.has(id), id));
  }
}

test("図書貸出の最小構成と拡張後の全節を目次から開ける", () => {
  const files = new Map();
  const [first, next] = read("docs/format.md").split("### 三節に拡張する");
  for (const [part, count] of [[first, 1], [next, 3]]) {
    for (const [, path, yaml] of part.matchAll(/^#{3,4} `([^`]+\.yaml)`\n\n```yaml\n([\s\S]*?)^```/gm)) {
      const doc = parseDocument(yaml);
      checkExampleVersion(path, doc);
      files.set(path, doc.toJS());
    }
    checkExample(files, count);
  }
});
