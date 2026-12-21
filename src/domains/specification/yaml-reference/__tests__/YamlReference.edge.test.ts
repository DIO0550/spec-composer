import { expect, test } from "vitest";
import { Result } from "@/utils/result";
import { YamlReference } from "../index";

const Library = "books/library.yaml";

test.each([
  [Library, "src", "../../outside.yaml"],
  [Library, "stateSrc", "../../outside.yaml"],
  [Library, "expirySrc", "../../outside.yaml"],
  ["index.yaml", "src", "../x.yaml"],
  [Library, "src", "a/../../../x.yaml"],
  [Library, "src", "..\\..\\x.yaml"],
  [Library, "src", "/x.yaml"],
  [Library, "src", "//host/x.yaml"],
  [Library, "src", "C:/x.yaml"],
  [Library, "src", "C:\\x.yaml"],
  [Library, "src", "\\\\host\\share\\x.yaml"],
  [Library, "src", "https://host/x.yaml"],
  [Library, "src", "file:///x.yaml"],
  [Library, "src", "data:text/plain,x"],
  [Library, "src", "../https://host/x.yaml"],
  [Library, "src", "../C:/x.yaml"],
  ["../books/library.yaml", "src", "copy.yaml"],
  ["/books/library.yaml", "src", "copy.yaml"],
  ["https://host/books/library.yaml", "src", "copy.yaml"],
  ["", "src", "copy.yaml"],
  ["books/", "src", "copy.yaml"],
  ["books/.", "src", "copy.yaml"],
  ["books/sub/..", "src", "copy.yaml"],
  [Library, "src", ""],
  [Library, "src", "sheets/"],
  [Library, "src", "sheets/."],
  [Library, "src", "sheets/sub/.."],
] as const)("%j の %s に %j を指定すると参照を拒否する", (from, key, value) => {
  expect(Result.isOk(YamlReference.resolve({ from, key, value }))).toBe(false);
});

test("連続する区切りを階層に数えずルートを越える参照を拒否する", () => {
  const result = YamlReference.resolve({
    from: Library,
    key: "src",
    value: "a///../../../x.yaml",
  });
  expect(Result.isOk(result)).toBe(false);
});

test.each([
  ["src", "../https://host/x.yaml"],
  ["src", "../C:/x.yaml"],
  ["stateSrc", "./https://host/x.yaml"],
  ["expirySrc", "shared\\C:\\x.yaml"],
] as const)("深い階層の %s でも参照途中の URL やドライブを拒否する（%j）", (key, value) => {
  const result = YamlReference.resolve({
    from: "books/sections/library.yaml",
    key,
    value,
  });
  expect(Result.isOk(result)).toBe(false);
});
