import { expect, test } from "vitest";
import { MigrationV1ToV2 } from "@/infra/__tests__/migration-v1-to-v2";
import { SchemaMigration } from "@/infra/__tests__/schema-migration";
import { Result } from "@/utils/result";
import {
  appendTitle,
  Book,
  checkTitle,
  EditableTitle,
  First,
  Index,
  libraryFiles,
  Title,
  ToThird,
} from "./fixtures";

function toSecond(step: MigrationV1ToV2 = First) {
  return { currentVersion: 2, steps: { 1: step } } as const;
}
const FirstStage = { from: 1, to: 2 } as const;

test("仮の現行版が v2 なら v2 の一式は差分なく返す", () => {
  expect(SchemaMigration.migrate(libraryFiles(2), toSecond())).toEqual(
    Result.ok({ files: libraryFiles(2), changes: [] }),
  );
});

test.each([Index, Book])("%s の構文が不正なら変換前に診断を返す", (path) => {
  const files = { ...libraryFiles(1), [path]: "title: ]" };
  expect(SchemaMigration.migrate(files, toSecond())).toMatchObject({
    error: { kind: "yaml", path, line: 1 },
  });
});

test("一段目の検証失敗で移行を止める", () => {
  const reason = "書名が重複しています";
  const step = MigrationV1ToV2.create(EditableTitle, appendTitle("A"), () =>
    Result.err(reason),
  );
  const steps = { ...ToThird.steps, 1: step };
  expect(
    SchemaMigration.migrate(libraryFiles(1), { ...ToThird, steps }),
  ).toEqual(Result.err({ ...FirstStage, kind: "validation", reason }));
});

test("変換が入力を書き換えようとしても原本を保って失敗段階を返す", () => {
  const original = libraryFiles(1);
  const step = MigrationV1ToV2.create(
    EditableTitle,
    ({ files }) => Result.ok(Object.assign(files, { [Book]: Title })),
    checkTitle(1, "A"),
  );
  const result = SchemaMigration.migrate(original, toSecond(step));
  expect(original).toEqual(libraryFiles(1));
  expect(result).toMatchObject({ error: { ...FirstStage, kind: "transform" } });
});

test.each([
  ["未知の値の書き換え", `${Title}\nx-count: 1`, `${Title}\nx-count: 2`],
  ["変換後の構文不正", Title, "title: ]"],
  [
    "アンカー経由の値の変更",
    `&base\n${Title}\nx-copy: *base`,
    "&base\ntitle: 新版\nx-copy: *base",
  ],
  [
    "複数行の値に付いたコメントの消失",
    "title: | # 書名\n  貸出\n",
    "title: |\n  貸出\n",
  ],
])("書名の変更を許しても%sは拒否する", (_, before, after) => {
  const original = { ...libraryFiles(1), [Book]: before };
  const step = MigrationV1ToV2.create(
    EditableTitle,
    ({ files }) => Result.ok({ ...files, [Book]: after }),
    checkTitle(1, "A"),
  );
  const result = SchemaMigration.migrate(original, toSecond(step));
  expect(result).toEqual(
    Result.err({ ...FirstStage, kind: "preservation", path: Book }),
  );
});

const Extra = "extra.yaml";
const { [Book]: removed, ...withoutBook } = libraryFiles(1);

test.each([
  ["ファイルの追加", Extra, { ...libraryFiles(1), [Extra]: removed }],
  ["ファイルの削除", Book, withoutBook],
  ["変更を許可した版の先取り", Index, libraryFiles(2)],
] as const)("%sは保全できなかったファイルを示す", (_, path, files) => {
  const step = MigrationV1ToV2.create(
    [{ path: Index, key: "schemaVersion" }],
    () => Result.ok(files),
    checkTitle(1, "A"),
  );
  const result = SchemaMigration.migrate(libraryFiles(1), toSecond(step));
  expect(result).toEqual(
    Result.err({ ...FirstStage, kind: "preservation", path }),
  );
});

test("検証中に保全確認済みの書名を書き換えようとすると検証に失敗する", () => {
  const step = MigrationV1ToV2.create(
    EditableTitle,
    appendTitle("A"),
    (files) => {
      Object.assign(files, { [Book]: Title });
      return Result.ok(undefined);
    },
  );
  const result = SchemaMigration.migrate(libraryFiles(1), toSecond(step));
  expect(result).toMatchObject({
    error: { ...FirstStage, kind: "validation" },
  });
});

test("移行済みの一式は呼び出し側から書き換えられない", () => {
  const { files } = Result.unwrap(
    SchemaMigration.migrate(libraryFiles(1), toSecond()),
  );
  expect(Reflect.set(files, Book, Title)).toBe(false);
});

test("登録後に許可項目を書名に変更しても書名の変更は認めない", () => {
  const field = { path: Book, key: "sections" };
  const step = MigrationV1ToV2.create(
    [field],
    appendTitle("A"),
    checkTitle(1, "A"),
  );
  field.key = "title";
  expect(SchemaMigration.migrate(libraryFiles(1), toSecond(step))).toEqual(
    Result.err({ ...FirstStage, kind: "preservation", path: Book }),
  );
});
