import { expect, test } from "vitest";
import {
  type SpecificationV2,
  VersionedSpecification,
} from "@/domains/specification/versioned-specification";
import { preservesYaml, withYamlVersion } from "@/libs/yaml-migration";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";
import { MigrationV2ToV3 } from "../index";

const advance = VersionedSpecification.advanceWith(
  preservesYaml,
  withYamlVersion,
);
const Index = "index.yaml";
const source: SpecificationV2 = {
  version: 2,
  files: { [Index]: "schemaVersion: 2\ntitle: 旧版\n" },
};

test("v2 の原文を維持したまま版だけを v3 に進められる", () => {
  const rule = MigrationV2ToV3.create(
    [],
    ({ files }) => Result.ok(files),
    () => Result.ok(undefined),
  );
  expect(MigrationV2ToV3.migrate(source, Option.some(rule), advance)).toEqual(
    Result.ok({
      version: 3,
      files: { [Index]: "schemaVersion: 3\ntitle: 旧版\n" },
    }),
  );
});

test("v2 の変換後に検証が失敗したら v3 を返さず理由を示す", () => {
  const reason = "参照先がありません";
  const rule = MigrationV2ToV3.create(
    [],
    ({ files }) => Result.ok(files),
    () => Result.err(reason),
  );
  expect(MigrationV2ToV3.migrate(source, Option.some(rule), advance)).toEqual(
    Result.err({ from: 2, to: 3, kind: "validation", reason }),
  );
});
