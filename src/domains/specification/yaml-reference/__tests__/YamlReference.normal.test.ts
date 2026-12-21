import { expect, test } from "vitest";
import { Result } from "@/utils/result";
import { YamlReference } from "../index";

test.each([
  {
    from: "index.yaml",
    key: "src",
    value: "books/library.yaml",
    path: "books/library.yaml",
  },
  {
    from: "loans/index.yaml",
    key: "src",
    value: "copy.yaml",
    path: "loans/copy.yaml",
  },
  {
    from: "books/library.yaml",
    key: "src",
    value: "../loans/index.yaml",
    path: "loans/index.yaml",
  },
  {
    from: "books/loans/index.yaml",
    key: "src",
    value: "../../shared/./a/../rules.yaml",
    path: "shared/rules.yaml",
  },
  {
    from: "books/library.yaml",
    key: "stateSrc",
    value: "../shared/rules.yaml",
    path: "shared/rules.yaml",
  },
  {
    from: "books/library.yaml",
    key: "expirySrc",
    value: "../shared/rules.yaml",
    path: "shared/rules.yaml",
  },
  {
    from: "books/./library.yaml",
    key: "src",
    value: "sheets/sub/../copy.yaml",
    path: "books/sheets/copy.yaml",
  },
] as const)("$from の $key に $value を指定すると $path を指す", ({
  path,
  ...reference
}) => {
  expect(YamlReference.resolve(reference)).toEqual(
    Result.ok({ kind: "file", path }),
  );
});

test("URL の形の source も資料名のまま保持する", () => {
  const value = "https://example.org/manual.yaml";
  expect(
    YamlReference.resolve({ from: "loans/copy.yaml", key: "source", value }),
  ).toEqual(Result.ok({ kind: "source", name: value }));
});

test("source に書かれた貸出規約を資料名として保持する", () => {
  const result = YamlReference.resolve({
    from: "loans/copy.yaml",
    key: "source",
    value: "貸出規約",
  });
  expect(result).toEqual(Result.ok({ kind: "source", name: "貸出規約" }));
});

test("記述元が逆斜線区切りでも同じフォルダのファイルを指す", () => {
  const result = YamlReference.resolve({
    from: "books\\library.yaml",
    key: "src",
    value: "copy.yaml",
  });
  expect(result).toEqual(Result.ok({ kind: "file", path: "books/copy.yaml" }));
});

test("参照先が逆斜線区切りでも親に戻って別のフォルダを指す", () => {
  const result = YamlReference.resolve({
    from: "books/library.yaml",
    key: "src",
    value: "..\\loans\\index.yaml",
  });
  expect(result).toEqual(Result.ok({ kind: "file", path: "loans/index.yaml" }));
});
