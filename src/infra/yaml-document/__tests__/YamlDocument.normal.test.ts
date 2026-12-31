import { expect, test } from "vitest";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";
import { YamlDocument } from "../index";

const LibraryIndex = `title: 図書貸出システム
initial: copy-model
books:
  - title: 貸出仕様書
    src: books/library.yaml
`;

test("コメントと CRLF を含む原文をそのまま保持する", () => {
  const source = "# 目次\r\ntitle: 図書貸出システム\r\n";
  expect(Result.unwrap(YamlDocument.parse(source)).source).toBe(source);
});

test.each([
  ["図書貸出の目次", LibraryIndex, { title: 1, initial: 2 }],
  ["先頭に空行を加えた目次", `\n${LibraryIndex}`, { title: 2, initial: 3 }],
])("%s で title と initial の宣言行を返す", (_, source, { title, initial }) => {
  const document = Result.unwrap(YamlDocument.parse(source));
  expect(document.keyLine(["title"])).toEqual(Option.some(title));
  expect(document.keyLine(["initial"])).toEqual(Option.some(initial));
});

test.each([
  ["目次と書名のキーが同じ", LibraryIndex, 4],
  ["値が次の行にある", "books:\n  - title:\n      A", 2],
])("%sときも一冊目の title の宣言行を返す", (_, source, line) => {
  const document = Result.unwrap(YamlDocument.parse(source));
  expect(document.keyLine(["books", 0, "title"])).toEqual(Option.some(line));
});

test("二冊の仕様書を記述順に読み込む", () => {
  const document = Result.unwrap(
    YamlDocument.parse("books:\n  - title: Z\n  - title: A"),
  );
  expect(document.value).toEqual({ books: [{ title: "Z" }, { title: "A" }] });
});

test("数値風のキーを文字列でたどれて数値と真偽値の型を保つ", () => {
  const document = Result.unwrap(YamlDocument.parse("1: 25\n2: false"));
  expect(document.keyLine(["2"])).toEqual(Option.some(2));
  expect(document.value).toEqual({ "1": 25, "2": false });
});
