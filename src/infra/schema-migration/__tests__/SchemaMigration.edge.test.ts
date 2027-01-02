import { expect, test } from "vitest";
import { MigrationV1ToV2 } from "@/infra/__tests__/migration-v1-to-v2";
import { MigrationV2ToV3 } from "@/infra/__tests__/migration-v2-to-v3";
import { SchemaMigration } from "@/infra/__tests__/schema-migration";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";
import {
  appendTitle,
  Book,
  Comment,
  checkTitle,
  EditableTitle,
  Extension,
  First,
  Index,
  libraryFiles,
} from "./fixtures";

test("製品の現行版を超えた v2 は移行せず宣言行を示す", () => {
  expect(SchemaMigration.migrate(libraryFiles(2))).toEqual(
    Result.err({
      kind: "unsupported",
      path: Index,
      key: "schemaVersion",
      line: Option.some(2),
    }),
  );
});

const rejected = () => Result.err("参照先がありません");

test.each([
  ["変換が未登録", {}, { kind: "missing" }],
  [
    "変換が失敗",
    { 2: MigrationV2ToV3.create(EditableTitle, rejected, checkTitle(2, "AB")) },
    { kind: "transform", reason: "参照先がありません" },
  ],
  [
    "検証が失敗",
    { 2: MigrationV2ToV3.create(EditableTitle, appendTitle("B"), rejected) },
    { kind: "validation", reason: "参照先がありません" },
  ],
] as const)("二段目の%sなら原本を保ち途中結果を返さない", (_, steps, cause) => {
  const original = libraryFiles(1);
  const result = SchemaMigration.migrate(original, {
    currentVersion: 3,
    steps: { 1: First, ...steps },
  });
  expect(original).toEqual(libraryFiles(1));
  expect(result).toEqual(Result.err({ from: 2, to: 3, ...cause }));
});

test.each([
  ["コメント消失", Book, [Comment, ""]],
  ["ネストした未知フィールドの消失", Book, ["  color: red\n", ""]],
  [
    "キー順の変更",
    Book,
    [
      `title: 貸出A${Comment}\n${Extension}`,
      `${Extension}title: 貸出A${Comment}\n`,
    ],
  ],
  ["ルートの版の先取り", Index, ["schemaVersion: 2", "schemaVersion: 3"]],
] as const)("二段目で%sが起きたらそのファイルを示し途中結果を返さない", (_, path, [
  before,
  after,
]) => {
  const step = MigrationV2ToV3.create(
    EditableTitle,
    ({ files }) =>
      Result.ok({ ...files, [path]: files[path].replace(before, after) }),
    () => Result.ok(undefined),
  );
  const original = libraryFiles(1);
  const result = SchemaMigration.migrate(original, {
    currentVersion: 3,
    steps: { 1: First, 2: step },
  });
  expect(original).toEqual(libraryFiles(1));
  expect(result).toEqual(
    Result.err({ from: 2, to: 3, kind: "preservation", path }),
  );
});

test("版のアンカーが未知フィールドから参照されていれば版更新を拒む", () => {
  const root = "schemaVersion: &v 1\nx-extra: *v\n";
  const original = { ...libraryFiles(1), [Index]: root };
  const step = MigrationV1ToV2.create(EditableTitle, appendTitle("A"), () =>
    Result.ok(undefined),
  );
  const result = SchemaMigration.migrate(original, {
    currentVersion: 2,
    steps: { 1: step },
  });
  expect(original).toEqual({ ...libraryFiles(1), [Index]: root });
  expect(result).toEqual(
    Result.err({ from: 1, to: 2, kind: "preservation", path: Index }),
  );
});
