import { expect, test } from "vitest";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";
import {
  type MigrationFormat,
  type MigrationStep,
  SchemaMigration,
} from "../index";

const Index = "index.yaml";
const TextFormat: MigrationFormat = {
  parse(source) {
    const version = Number(source.split("|")[0]);
    return Result.ok({
      value: { schemaVersion: version },
      keyLine: () => Option.some(1),
      isIntegerAt: () => Number.isInteger(version),
    });
  },
  preserves({ before, after, canEdit }) {
    return canEdit("title") && before.split("|")[0] === after.split("|")[0];
  },
  withVersion: (source, version) =>
    Option.some(source.replace(/^\d+/, String(version))),
};

function rename(from: 1 | 2): MigrationStep {
  return {
    editable: [{ path: Index, key: "title" }],
    transform: (files) => Result.ok({ [Index]: files[Index] + from }),
    validate: (files) =>
      files[Index].startsWith(`${from}|`)
        ? Result.ok(undefined)
        : Result.err("検証時の版が異なります"),
  };
}

const ToThird: SchemaMigration = {
  currentVersion: 3,
  stepFrom: (from) => Option.some(rename(from)),
};

test.each([
  ["1|書名", "3|書名12"],
  ["2|書名", "3|書名2"],
])("%s から必要な段階だけを検証し、最終版との差分だけを返す", (before, after) => {
  const result = SchemaMigration.preview(
    { [Index]: before },
    ToThird,
    TextFormat,
  );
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
    stepFrom: (from) => (from === 1 ? Option.some(rename(from)) : Option.none),
  };
  expect(
    SchemaMigration.preview({ [Index]: "1|書名" }, migration, TextFormat),
  ).toEqual(Result.err({ from: 2, to: 3, kind: "missing" }));
});
