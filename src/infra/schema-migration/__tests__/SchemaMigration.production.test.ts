import { expect, expectTypeOf, test } from "vitest";
import type { SchemaVersion } from "@/infra/schema-version";
import type {
  VersionedSpecification,
  VersionList,
} from "@/infra/versioned-specification";
import { Option } from "@/utils/option";
import { Result } from "@/utils/result";
import { SchemaMigration } from "../index";

const Index = "index.yaml";
const Library = "title: 図書館\nbooks: [{ title: 貸出, src: book.yaml }]\n";

test.each([
  ["明示した v1", `schemaVersion: 1\n${Library}`],
  ["版を省いた目次", Library],
])("製品は%sを現行版とし、子を解析せず原文と空の差分を返す", (_, source) => {
  const files = { [Index]: source, "book.yaml": "title: ]" };
  expect(SchemaMigration.migrate(files)).toEqual(
    Result.ok({ files, changes: [] }),
  );
});

test("製品は v2 を未対応として宣言行を示す", () => {
  expect(SchemaMigration.migrate({ [Index]: "\nschemaVersion: 2" })).toEqual(
    Result.err({
      kind: "unsupported",
      path: Index,
      key: "schemaVersion",
      line: Option.some(2),
    }),
  );
});

test("製品の現行版は v1 に限られ、移行区間を登録できない", () => {
  type Configuration = NonNullable<
    Parameters<typeof SchemaMigration.migrate>[1]
  >;
  expectTypeOf<Configuration["currentVersion"]>().toEqualTypeOf<1>();
  expectTypeOf<{ 1: unknown }>().not.toExtend<Configuration["steps"]>();
  expectTypeOf<
    NonNullable<Parameters<typeof SchemaVersion.fromRoot>[1]>
  >().toEqualTypeOf<1>();
  expectTypeOf<SchemaVersion>().toEqualTypeOf<
    Readonly<{ kind: "current"; version: 1 }>
  >();
});

type VersionArguments<V extends VersionList> =
  | Parameters<typeof SchemaVersion.forVersions<V>>[0]
  | Parameters<typeof VersionedSpecification.forVersions<V>>[0]
  | Parameters<typeof SchemaMigration.forVersions<V>>[0];

test("対応版は v1 からの連番だけを受け付ける", () => {
  expectTypeOf<readonly [1]>().toExtend<VersionArguments<readonly [1]>>();
  expectTypeOf<readonly [1, 2, 3]>().toExtend<
    VersionArguments<readonly [1, 2, 3]>
  >();
  expectTypeOf<readonly [1, 3]>().not.toExtend<
    VersionArguments<readonly [1, 3]>
  >();
  expectTypeOf<readonly [1, 2, 1]>().not.toExtend<
    VersionArguments<readonly [1, 2, 1]>
  >();
});

test("対応版は v1 から始まっても長さが未確定の版列を受け付けない", () => {
  expectTypeOf<readonly [1, ...number[]]>().not.toExtend<
    VersionArguments<readonly [1, ...number[]]>
  >();
});
