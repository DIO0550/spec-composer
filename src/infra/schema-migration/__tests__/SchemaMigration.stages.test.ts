import { expect, test } from "vitest";
import { MigrationV1ToV2 } from "@/infra/__tests__/migration-v1-to-v2";
import { MigrationV2ToV3 } from "@/infra/__tests__/migration-v2-to-v3";
import { SchemaMigration } from "@/infra/__tests__/schema-migration";
import {
  type SpecificationFiles,
  type SpecificationV1,
  type SpecificationV2,
  VersionedSpecification,
} from "@/infra/__tests__/versioned-specification";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";

const Index = "index.yaml";
const migrateText = SchemaMigration.migrateWith(
  (source) => {
    const version = Number(source.split("|")[0]);
    return Result.ok({
      value: { schemaVersion: version },
      keyLine: () => Option.some(1),
      isIntegerAt: () => Number.isInteger(version),
    });
  },
  VersionedSpecification.advanceWith(
    ({ before, after }, canEdit) => {
      return canEdit("title") && before.split("|")[0] === after.split("|")[0];
    },
    (source, version) => Option.some(source.replace(/^\d+/, String(version))),
  ),
);

function rename({ files, version }: SpecificationV1 | SpecificationV2) {
  return Result.ok({ [Index]: files[Index] + version });
}

function validateVersion(from: 1 | 2) {
  return (files: SpecificationFiles) =>
    files[Index].startsWith(`${from}|`)
      ? Result.ok(undefined)
      : Result.err("検証時の版が異なります");
}

const EditableTitle = [{ path: Index, key: "title" }];
const First = MigrationV1ToV2.create(EditableTitle, rename, validateVersion(1));
const Second = MigrationV2ToV3.create(
  EditableTitle,
  rename,
  validateVersion(2),
);
const ToThird: SchemaMigration = {
  currentVersion: 3,
  steps: { 1: First, 2: Second },
};

test.each([
  ["1|書名", "3|書名12"],
  ["2|書名", "3|書名2"],
])("%s から必要な段階だけを検証し、最終版との差分だけを返す", (before, after) => {
  const result = migrateText({ [Index]: before }, ToThird);
  expect(result).toEqual(
    Result.ok({
      files: { [Index]: after },
      changes: [{ path: Index, before, after }],
    }),
  );
});

test("二段目を適用できないときは一段目の結果を返さない", () => {
  const migration: SchemaMigration = {
    ...ToThird,
    steps: { 1: First },
  };
  expect(migrateText({ [Index]: "1|書名" }, migration)).toEqual(
    Result.err({ from: 2, to: 3, kind: "missing" }),
  );
});

test("表題を変更できるファイルでもファイル自体の削除は拒否する", () => {
  const path = "extra.yaml";
  const files = { [Index]: "1|目次", [path]: "1|書名" };
  const rule = MigrationV1ToV2.create(
    [{ path, key: "title" }],
    ({ files }) => Result.ok({ [Index]: files[Index] }),
    validateVersion(1),
  );
  const result = migrateText(files, { currentVersion: 2, steps: { 1: rule } });
  expect(result).toEqual(
    Result.err({ from: 1, to: 2, kind: "preservation", path }),
  );
});
