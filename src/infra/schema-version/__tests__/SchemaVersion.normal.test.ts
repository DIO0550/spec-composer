import { expect, test } from "vitest";
import { SchemaVersion } from "@/infra/__tests__/schema-version";
import { YamlDocument } from "@/infra/yaml-document";
import { Result } from "@/utils/result";

const Library = `title: 図書貸出システム
initial: copy-model
books:
  - title: 貸出仕様書
    src: books/library.yaml
`;

const Versions = [
  ["明示した v1", `schemaVersion: 1\n${Library}`],
  ["版を省いた図書貸出の目次", Library],
] as const;

test.each([
  ...Versions,
  [
    "初期節と版を省いた複数冊の目次",
    `title: 図書館
books:
  - {title: 貸出, src: books/../loans.yaml}
  - {title: 返却, src: returns.yaml}`,
  ],
] as const)("%s は現行版として読み込める", (_, source) => {
  const root = Result.unwrap(YamlDocument.parse(source));
  expect(SchemaVersion.fromRoot(root)).toEqual(
    Result.ok({ kind: "current", version: 1 }),
  );
});

test("16 進数の 0x1 で明示した版は現行の v1 になる", () => {
  const root = Result.unwrap(YamlDocument.parse("schemaVersion: 0x1"));
  expect(SchemaVersion.fromRoot(root)).toEqual(
    Result.ok({ kind: "current", version: 1 }),
  );
});

test("版のない目次を判定しても原文と解析値に版を書き足さない", () => {
  const root = Result.unwrap(YamlDocument.parse(Library));
  const original = structuredClone(root.value);
  SchemaVersion.fromRoot(root);
  expect(root.source).toBe(Library);
  expect(root.value).toEqual(original);
});

test.each(
  Versions,
)("現行が v2 のとき%s は v1 からの移行対象になる", (_, source) => {
  const root = Result.unwrap(YamlDocument.parse(source));
  expect(SchemaVersion.fromRoot(root, 2)).toEqual(
    Result.ok({ kind: "migration", version: 1 }),
  );
});

test("目次の形がなくても YAML 1.1 のマージ元で明示した v1 は現行版になる", () => {
  const source =
    "%YAML 1.1\n---\nversion: &v 1\nbase: &base {schemaVersion: *v}\n<<: *base";
  const root = Result.unwrap(YamlDocument.parse(source));
  expect(SchemaVersion.fromRoot(root)).toEqual(
    Result.ok({ kind: "current", version: 1 }),
  );
});
