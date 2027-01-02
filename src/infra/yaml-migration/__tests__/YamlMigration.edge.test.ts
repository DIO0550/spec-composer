import { expect, test } from "vitest";
import { Option } from "@/utils/option";
import { withYamlVersion } from "../index";

test.each([
  -1, 0, 1.5,
])("正整数でない %s を目次の版に書き込めない", (version) => {
  expect(withYamlVersion("schemaVersion: 1", version)).toEqual(Option.none);
});
