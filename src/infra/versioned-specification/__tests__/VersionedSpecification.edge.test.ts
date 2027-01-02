import { expect, test } from "vitest";
import { VersionedSpecification } from "@/infra/__tests__/versioned-specification";
import { preservesYaml, withYamlVersion } from "@/infra/yaml-migration";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";

test("区間一覧から選んだ v2 から v3 への移行は v1 の入力を拒む", () => {
  const { stages, createStage, advanceWith } = VersionedSpecification;
  const second = createStage(stages[1]);
  const rule = second.create(
    [],
    ({ files }) => Result.ok(files),
    () => Result.ok(undefined),
  );
  const migrated = second.migrate(
    { version: 1, files: { "index.yaml": "schemaVersion: 1" } },
    Option.some(rule),
    advanceWith(preservesYaml, withYamlVersion),
  );
  expect(migrated).toEqual(
    Result.err({
      from: 2,
      to: 3,
      kind: "transform",
      reason: "入力版 v1 が移行元の版 v2 と一致しません。",
    }),
  );
});
