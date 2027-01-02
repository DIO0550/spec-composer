import { expect, test } from "vitest";
import { MigrationV1ToV2 } from "@/infra/__tests__/migration-v1-to-v2";
import { MigrationV2ToV3 } from "@/infra/__tests__/migration-v2-to-v3";
import { SchemaMigration } from "@/infra/__tests__/schema-migration";
import { Result } from "@/utils/result";
import {
  appendTitle,
  Book,
  Books,
  checkTitle,
  EditableTitle,
  First,
  Index,
  Library,
  libraryFiles,
  ToThird,
} from "./fixtures";

test.each([
  ["明示した版を保つ", libraryFiles(1)[Index]],
  ["版がない目次に版を追加しない", Library],
])("現行の v1 は差分がなく%s", (_, root) => {
  const files = { ...libraryFiles(1), [Index]: root };
  expect(SchemaMigration.migrate(files)).toEqual(
    Result.ok({ files: { ...files }, changes: [] }),
  );
});

test.each([
  [
    2,
    "B",
    {
      1: First,
      2: MigrationV2ToV3.create(
        EditableTitle,
        appendTitle("B"),
        checkTitle(2, "B"),
      ),
    },
  ],
  [1, "AB", ToThird.steps],
] as const)("v%i から必要な段階を一度ずつ適用し原本から v3 までの差分だけを返す", (version, suffix, steps) => {
  const before = libraryFiles(version);
  const after = libraryFiles(3, suffix);
  const changes = ([Index, Book] as const).map((path) => ({
    path,
    before: before[path],
    after: after[path],
  }));
  const result = SchemaMigration.migrate(before, { currentVersion: 3, steps });
  expect(before).toEqual(libraryFiles(version));
  expect(result).toEqual(Result.ok({ files: after, changes }));
});

const ImplicitStep = MigrationV1ToV2.create(
  [],
  ({ files }) => Result.ok(files),
  () => Result.ok(undefined),
);

test.each([
  [
    "フロー形式",
    `{title: 図書館, ${Books}}`,
    `{schemaVersion: 2, title: 図書館, ${Books}}`,
  ],
  [
    "字下げと CRLF のあるブロック形式",
    `# 目次\r\n  title: 図書館\r\n  ${Books}\r\n`,
    `# 目次\r\n  schemaVersion: 2\r\n  title: 図書館\r\n  ${Books}\r\n`,
  ],
])("版を省いた%sの目次は移行時にルートだけに v2 を追加する", (_, before, after) => {
  const files = { ...libraryFiles(1), [Index]: before };
  const result = SchemaMigration.migrate(files, {
    currentVersion: 2,
    steps: { 1: ImplicitStep },
  });
  expect(result).toEqual(
    Result.ok({
      files: { ...files, [Index]: after },
      changes: [{ path: Index, before, after }],
    }),
  );
});

test("移行で変更した一式を再入力しても差分は生じない", () => {
  const first = Result.unwrap(
    SchemaMigration.migrate(libraryFiles(1), ToThird),
  );
  expect(first.changes).not.toHaveLength(0);
  expect(SchemaMigration.migrate(first.files, ToThird)).toEqual(
    Result.ok({ files: libraryFiles(3, "AB"), changes: [] }),
  );
});
