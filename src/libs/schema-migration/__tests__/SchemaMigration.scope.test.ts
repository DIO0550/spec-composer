import { expect, test } from "vitest";
import { Result } from "@/utils/result";
import { type MigrationStep, previewSchemaMigration } from "../index";
import { Book, Index, libraryFiles } from "./fixtures";

test("パスやキーにコロンがあっても別ファイルの書名の変更許可は引き継がない", () => {
  const path = "books/a.yaml:b.yaml";
  const original = {
    ...libraryFiles(1),
    "books/a.yaml": "b.yaml:title: 貸出",
    [path]: "id: book\ntitle: 貸出",
  };
  const step: MigrationStep = {
    editable: [
      { path: Book, key: "title" },
      { path: "books/a.yaml", key: "b.yaml:title" },
      { path, key: "id" },
    ],
    transform: (files) =>
      Result.ok({ ...files, [path]: "id: book\ntitle: 返却" }),
    validate: () => Result.ok(undefined),
  };
  const result = previewSchemaMigration(original, {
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
  const step: MigrationStep = {
    editable: [],
    transform: Result.ok,
    validate: () => Result.ok(undefined),
  };
  const result = previewSchemaMigration(files, {
    currentVersion: 2,
    steps: { 1: step },
  });
  expect(result).toEqual(
    Result.err({ from: 1, to: 2, kind: "preservation", path: Index }),
  );
});
