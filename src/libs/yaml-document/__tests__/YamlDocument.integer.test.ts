import { expect, test } from "vitest";
import { Result } from "@/utils/result";
import { YamlDocument } from "../index";

test.each([
  ["1", true],
  ["*count", true],
  ["1.0", false],
  ["1e0", false],
  ['"1"', false],
] as const)("YAML の %s の整数判定は %s になる", (value, expected) => {
  const source = `count: &count 1\nitems: [${value}]`;
  const document = Result.unwrap(YamlDocument.parse(source));
  expect(document.isIntegerAt(["items", 0])).toBe(expected);
});
