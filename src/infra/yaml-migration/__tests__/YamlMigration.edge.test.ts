import { expect, test } from "vitest";
import { Option } from "@/utils/option";
import { withYamlVersion } from "../index";

test.each([
  -1, 0, 1.5,
])("正整数でない %s を目次の版に書き込めない", (version) => {
  expect(withYamlVersion("schemaVersion: 1", version)).toEqual(Option.none);
});

test("安全な整数の上限を目次の版に書き込める", () => {
  expect(withYamlVersion("schemaVersion: 1", Number.MAX_SAFE_INTEGER)).toEqual(
    Option.some("schemaVersion: 9007199254740991"),
  );
});

test.each([
  Number.MAX_SAFE_INTEGER + 1,
  1e21,
])("安全な整数の上限を超える %s を目次の版に書き込めない", (version) => {
  expect(withYamlVersion("schemaVersion: 1", version)).toEqual(Option.none);
});
