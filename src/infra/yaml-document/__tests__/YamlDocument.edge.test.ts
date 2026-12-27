import { expect, test } from "vitest";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";
import { YamlDocument } from "../index";

const DuplicateTitle = "title: 貸出\ntitle: 返却";

test("存在しないキーには宣言行がない", () => {
  const document = Result.unwrap(YamlDocument.parse("title: 図書貸出システム"));
  expect(document.keyLine(["initial"])).toEqual(Option.none);
});

test.each([
  ["未解決のエイリアス", "title: *missing"],
  ["重複キー", DuplicateTitle],
  ["構文不正", "books: [貸出"],
  ["複数文書", "title: 貸出\n---\ntitle: 返却"],
  ["コメントのみ", "# 目次"],
  ["独自実行タグ", "title: !exec 貸出"],
])("%s は読込エラーになる", (_, source) => {
  expect(Result.isOk(YamlDocument.parse(source))).toBe(false);
});

test("キーが重複したときは後の宣言行と原因を示す", () => {
  const result = YamlDocument.parse(DuplicateTitle);
  expect(result).toMatchObject({
    error: { line: 2, message: expect.stringMatching(/重複|unique/i) },
  });
});

test("解決できた参照に続いて未定義のエイリアスがあるときは後者の行を示す", () => {
  const source = "name: &book 図書\ntitle: *book\ninitial: *missing";
  expect(YamlDocument.parse(source)).toMatchObject({ error: { line: 3 } });
});

test.each([
  ["二冊目", 1, Option.some(3)],
  ["範囲外の三冊目", 2, Option.none],
])("%s の title の宣言行を配列の添字で区別する", (_, index, expected) => {
  const document = Result.unwrap(
    YamlDocument.parse("books:\n  - title: Z\n  - title: A"),
  );
  expect(document.keyLine(["books", index, "title"])).toEqual(expected);
});

test("複数文書のときは二つ目の文書の開始行を示す", () => {
  const result = YamlDocument.parse("title: 貸出\n---\ntitle: 返却");
  expect(result).toMatchObject({ error: { line: 2 } });
});

test("数値風のキーは引用符の有無だけが違っても後の行で重複になる", () => {
  const result = YamlDocument.parse('"1": A\n1: B');
  expect(result).toMatchObject({
    error: { line: 2, message: expect.stringMatching(/重複|unique/i) },
  });
});

test("配列をマッピングのキーにすると読込エラーになる", () => {
  expect(Result.isOk(YamlDocument.parse("? [a, b]\n: 貸出"))).toBe(false);
});

test.each([
  ["YAML 1.2 の <<", "<<: {count: 1}"],
  ["YAML 1.1 で引用した <<", '%YAML 1.1\n---\n"<<": {count: 1}'],
])("%s は子のキーをルートにマージしない", (_, source) => {
  const document = Result.unwrap(YamlDocument.parse(source));
  expect(document.keyLine(["count"])).toEqual(Option.none);
  expect(document.isIntegerAt(["count"])).toBe(false);
});

test("途中のキーがなければ同名の末尾キーを別の階層から拾わない", () => {
  const document = Result.unwrap(
    YamlDocument.parse("book: {pages: {count: 1}}"),
  );
  const path = ["book", "missing", "pages", "count"] as const;
  expect(document.keyLine(path)).toEqual(Option.none);
  expect(document.isIntegerAt(path)).toBe(false);
});
