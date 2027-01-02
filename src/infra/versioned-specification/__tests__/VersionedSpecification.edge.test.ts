import { expect, test } from "vitest";
import { VersionedSpecification } from "@/infra/__tests__/versioned-specification";
import { preservesYaml, withYamlVersion } from "@/infra/yaml-migration";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";
import { VersionedSpecification as Specification } from "../index";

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

test("移行区間は次の版がある隣接した版の組に限られる", () => {
  expect(Specification.forVersions([1]).stages).toEqual([]);
  expect(VersionedSpecification.stages).toEqual([
    { from: 1, to: 2 },
    { from: 2, to: 3 },
  ]);
});

test("区間一覧から選んだ v1 から v2 への移行は v2 の入力を拒む", () => {
  const { stages, createStage, advanceWith } = VersionedSpecification;
  const first = createStage(stages[0]);
  const rule = first.create(
    [],
    ({ files }) => Result.ok(files),
    () => Result.ok(undefined),
  );
  const migrated = first.migrate(
    { version: 2, files: { "index.yaml": "schemaVersion: 2" } },
    Option.some(rule),
    advanceWith(preservesYaml, withYamlVersion),
  );
  expect(migrated).toEqual(
    Result.err({
      from: 1,
      to: 2,
      kind: "transform",
      reason: "入力版 v2 が移行元の版 v1 と一致しません。",
    }),
  );
});
