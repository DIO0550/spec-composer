import { expect, test } from "vitest";
import { MigrationV1ToV2 } from "@/infra/__tests__/migration-v1-to-v2";
import { SchemaMigration } from "@/infra/__tests__/schema-migration";
import { Result } from "@/utils/result";
import { Book, Index, libraryFiles } from "./fixtures";

test("パスやキーにコロンがあっても別ファイルの書名の変更許可は引き継がない", () => {
  const path = "books/a.yaml:b.yaml";
  const original = {
    ...libraryFiles(1),
    "books/a.yaml": "b.yaml:title: 貸出",
    [path]: "id: book\ntitle: 貸出",
  };
  const step = MigrationV1ToV2.create(
    [
      { path: Book, key: "title" },
      { path: "books/a.yaml", key: "b.yaml:title" },
      { path, key: "id" },
    ],
    ({ files }) => Result.ok({ ...files, [path]: "id: book\ntitle: 返却" }),
    () => Result.ok(undefined),
  );
  const result = SchemaMigration.migrate(original, {
    currentVersion: 2,
    steps: { 1: step },
  });
  expect(result).toEqual(
    Result.err({ from: 1, to: 2, kind: "preservation", path }),
  );
});

test("マージ元から取り込んだ版をルートへの追記で上書きしない", () => {
  const files = {
    [Index]: "%YAML 1.1\n---\nbase: &base {schemaVersion: 1}\n<<: *base\n",
  };
  const step = MigrationV1ToV2.create(
    [],
    ({ files }) => Result.ok(files),
    () => Result.ok(undefined),
  );
  const result = SchemaMigration.migrate(files, {
    currentVersion: 2,
    steps: { 1: step },
  });
  expect(result).toEqual(
    Result.err({ from: 1, to: 2, kind: "preservation", path: Index }),
  );
});
