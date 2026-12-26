import { expect, test } from "vitest";
import {
  type SpecificationV1,
  VersionedSpecification,
} from "@/domains/specification/versioned-specification";
import { preservesYaml, withYamlVersion } from "@/libs/yaml-migration";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";
import { MigrationV1ToV2 } from "../index";

const advance = VersionedSpecification.advanceWith(
  preservesYaml,
  withYamlVersion,
);
const Index = "index.yaml";
const source: SpecificationV1 = {
  version: 1,
  files: { [Index]: "schemaVersion: 1\ntitle: 旧版\n" },
};

test("v1 の表題を変換し、版を進める前に一式を検証して v2 を返す", () => {
  const rule = MigrationV1ToV2.create(
    [{ path: Index, key: "title" }],
    ({ files }) => Result.ok({ [Index]: files[Index].replace("旧版", "新版") }),
    (files) =>
      files[Index] === "schemaVersion: 1\ntitle: 新版\n"
        ? Result.ok(undefined)
        : Result.err("未検証の版です"),
  );
  expect(MigrationV1ToV2.migrate(source, Option.some(rule), advance)).toEqual(
    Result.ok({
      version: 2,
      files: { [Index]: "schemaVersion: 2\ntitle: 新版\n" },
    }),
  );
});

test("v1 の移行規則がなければ v2 を返さず失敗した区間を示す", () => {
  expect(MigrationV1ToV2.migrate(source, Option.none, advance)).toEqual(
    Result.err({ from: 1, to: 2, kind: "missing" }),
  );
});
