import { expectTypeOf, test } from "vitest";
import type { MigrationV1ToV2 } from "@/infra/__tests__/migration-v1-to-v2";
import type { MigrationV2ToV3 } from "@/infra/__tests__/migration-v2-to-v3";
import type { SchemaMigration } from "@/infra/__tests__/schema-migration";
import type {
  AdvanceVersion,
  SpecificationV1,
  SpecificationV2,
  SpecificationV3,
  StageFailure,
  VersionedSpecification,
} from "@/infra/__tests__/versioned-specification";
import type { Result } from "@/utils/result";

test("v1 から v2、v2 から v3 の順にだけ移行を接続できる", () => {
  type First = typeof MigrationV1ToV2.migrate;
  type Second = typeof MigrationV2ToV3.migrate;
  expectTypeOf<Parameters<First>[0]>().toEqualTypeOf<SpecificationV1>();
  expectTypeOf<ReturnType<First>>().toEqualTypeOf<
    Result<SpecificationV2, StageFailure>
  >();
  expectTypeOf<Parameters<Second>[0]>().toEqualTypeOf<SpecificationV2>();
  expectTypeOf<ReturnType<Second>>().toEqualTypeOf<
    Result<SpecificationV3, StageFailure>
  >();
  expectTypeOf<SpecificationV1>().not.toExtend<Parameters<Second>[0]>();
  expectTypeOf<SpecificationV3>().not.toExtend<Parameters<First>[0]>();
});

test("移行規則を逆順に登録できず、原文保全を経ない関数も登録できない", () => {
  type Steps = SchemaMigration["steps"];
  expectTypeOf<MigrationV2ToV3>().not.toExtend<Steps[1]>();
  expectTypeOf<MigrationV1ToV2>().not.toExtend<Steps[2]>();
  type Unchecked = (
    source: SpecificationV1,
  ) => Result<SpecificationV2, StageFailure>;
  expectTypeOf<Unchecked>().not.toExtend<Steps[1]>();
  expectTypeOf<
    (...args: Parameters<AdvanceVersion>) => ReturnType<AdvanceVersion>
  >().not.toExtend<AdvanceVersion>();
});

test("特定の版だけを扱う移行規則をすべての旧版に適用できる規則として扱えない", () => {
  type SharedRule = ReturnType<typeof VersionedSpecification.createRule>;
  expectTypeOf<MigrationV1ToV2>().not.toExtend<SharedRule>();
  expectTypeOf<MigrationV2ToV3>().not.toExtend<SharedRule>();
});

test("入力版が確定するまで v2 から v3 への移行を適用できない", () => {
  type Input = Parameters<typeof VersionedSpecification.apply>[0];
  expectTypeOf<{
    source: SpecificationV1 | SpecificationV2;
    stage: { from: 2; to: 3 };
  }>().not.toExtend<Input>();
});
