import { expect, test } from "vitest";
import { Result } from "@/utils/result";
import { previewSchemaMigration } from "../index";
import { Book, libraryFiles, ToThird } from "./fixtures";

test("子の構文エラーは旧版の移行前に検出し、現行版の移行判定では原文のまま返す", () => {
  const files = { ...libraryFiles(1), [Book]: "title: ]" };
  expect(previewSchemaMigration(files)).toEqual(
    Result.ok({ files, changes: [] }),
  );
  expect(previewSchemaMigration(files, ToThird)).toMatchObject({
    error: { kind: "yaml", path: Book, line: 1 },
  });
});
