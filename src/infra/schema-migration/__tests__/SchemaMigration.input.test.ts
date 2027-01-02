import { expect, test } from "vitest";
import { SchemaMigration } from "@/infra/__tests__/schema-migration";
import { Result } from "@/utils/result";
import { Book, libraryFiles, ToThird } from "./fixtures";

test("子の構文エラーは旧版の移行前に検出し、現行版の移行判定では原文のまま返す", () => {
  const files = { ...libraryFiles(1), [Book]: "title: ]" };
  expect(SchemaMigration.migrate(files)).toEqual(
    Result.ok({ files, changes: [] }),
  );
  expect(SchemaMigration.migrate(files, ToThird)).toMatchObject({
    error: { kind: "yaml", path: Book, line: 1 },
  });
});
