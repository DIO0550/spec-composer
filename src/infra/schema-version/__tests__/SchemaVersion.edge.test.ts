import { expect, test } from "vitest";
import { YamlDocument } from "@/infra/yaml-document";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";
import { SchemaVersion } from "../index";

const Location = { path: "index.yaml", key: "schemaVersion" } as const;
const Book = "{title: 貸出, src: books/library.yaml}";
const Index = `title: 図書館\nbooks: [${Book}]`;

test.each([
  "null",
  '"1"',
  "0",
  "-1",
  "1.5",
  "1.0",
  "1e0",
])("既存の目次に %s を明示すると不正な版として宣言行を示す", (value) => {
  const source = `${Index}\nschemaVersion: ${value}`;
  const root = Result.unwrap(YamlDocument.parse(source));
  expect(SchemaVersion.fromRoot(root)).toEqual(
    Result.err({ ...Location, kind: "invalid", line: Option.some(3) }),
  );
});

test("空行の後で v2 を宣言すると未対応の版としてキーの行を示す", () => {
  const source = `\nschemaVersion:\n  2\n${Index}`;
  const root = Result.unwrap(YamlDocument.parse(source));
  expect(SchemaVersion.fromRoot(root)).toEqual(
    Result.err({ ...Location, kind: "unsupported", line: Option.some(2) }),
  );
});

test.each([
  ["ルートが配列", `[${Book}]`],
  ["章の目次", "title: 貸出管理\nsheets: [copy.yaml]"],
  ["表題が空", `title: ""\nbooks: [${Book}]`],
  ["書籍が空配列", "title: 図書館\nbooks: []"],
  ["books が配列以外", `title: 図書館\nbooks: ${Book}`],
  ["二冊目が文字列", `title: 図書館\nbooks: [${Book}, 返却]`],
  ["書名が未指定", "title: 図書館\nbooks: [{src: book.yaml}]"],
  ["参照が数値", "title: 図書館\nbooks: [{title: 貸出, src: 1}]"],
  ["絶対パス", "title: 図書館\nbooks: [{title: 貸出, src: /x.yaml}]"],
  ["URL", "title: 図書館\nbooks: [{title: 貸出, src: https://host/x.yaml}]"],
  ["ルート越え", "title: 図書館\nbooks: [{title: 貸出, src: ../x.yaml}]"],
])("版を省いた目次で「%s」の場合は宣言行なしで判別不能と診断する", (_, source) => {
  const root = Result.unwrap(YamlDocument.parse(source));
  expect(SchemaVersion.fromRoot(root)).toEqual(
    Result.err({ ...Location, kind: "unknown", line: Option.none }),
  );
});

test.each([
  ["<<: {schemaVersion: 2}", "unsupported", 3],
  ["defaults: &base\n  schemaVersion: null\n<<: *base", "invalid", 4],
  ["<<:\n  - {schemaVersion: 1.0}\n  - {schemaVersion: 1}", "invalid", 4],
  ["<<: {schemaVersion: 1.0}\nschemaVersion: 2", "unsupported", 4],
  [
    "sources: &list\n  - {}\n  - {<<: {schemaVersion: 2}}\n<<: *list",
    "unsupported",
    5,
  ],
] as const)("YAML 1.1 の %s では採用したキーの宣言行と版の診断を返す", (declarations, kind, line) => {
  const source = `%YAML 1.1\n---\n${declarations}\n${Index}`;
  const root = Result.unwrap(YamlDocument.parse(source));
  expect(SchemaVersion.fromRoot(root)).toEqual(
    Result.err({ ...Location, kind, line: Option.some(line) }),
  );
});

test.each([
  ["ルートが null", "null"],
  ["表題が数値", `title: 1\nbooks: [${Book}]`],
  ["書籍が null", "title: 図書館\nbooks: [null]"],
  ["書名が数値", "title: 図書館\nbooks: [{title: 1, src: book.yaml}]"],
  [
    "二冊目の参照がルート外",
    `title: 図書館\nbooks: [${Book}, {title: 返却, src: ../c.yaml}]`,
  ],
])("版がなく%sなら宣言行なしで判別不能と診断する", (_, source) => {
  const root = Result.unwrap(YamlDocument.parse(source));
  expect(SchemaVersion.fromRoot(root)).toEqual(
    Result.err({ ...Location, kind: "unknown", line: Option.none }),
  );
});

test.each([
  ["schemaVersion: 3", "unsupported", 1],
  [
    "%YAML 1.1\n---\nbase: &base {schemaVersion: 2}\n<<: [*base]",
    "unsupported",
    3,
  ],
  ["value: &one 1.0\nschemaVersion: *one", "invalid", 2],
] as const)("%s の版を %s と診断して宣言行を示す", (declarations, kind, line) => {
  const root = Result.unwrap(YamlDocument.parse(`${declarations}\n${Index}`));
  expect(SchemaVersion.fromRoot(root)).toEqual(
    Result.err({ ...Location, kind, line: Option.some(line) }),
  );
});
