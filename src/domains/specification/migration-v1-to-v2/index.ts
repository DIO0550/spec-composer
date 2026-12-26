import {
  type AdvanceVersion,
  type SpecificationV1,
  type SpecificationV2,
  type StageFailure,
  VersionedSpecification,
} from "@/domains/specification/versioned-specification";
import type { Option } from "@/utils/option";
import { Result } from "@/utils/result";

const Stage = { from: 1, to: 2 } as const;
const create = VersionedSpecification.createRule<SpecificationV1>;

/** v1 を受け取り、検証を経て v2 に進める移行規則。 */
export type MigrationV1ToV2 = ReturnType<typeof create>;

/** v1 から v2 への移行。 */
export const MigrationV1ToV2 = {
  create,

  /**
   * v1 の一式を v2 に移行する。
   *
   * @param source 移行元の一式
   * @param migration この段階に登録された移行規則
   * @param advance 原文保全と検証を経て版を進める操作
   * @returns v2 の一式。未登録または移行失敗時は段階と原因
   */
  migrate(
    source: SpecificationV1,
    migration: Option<MigrationV1ToV2>,
    advance: AdvanceVersion,
  ): Result<SpecificationV2, StageFailure> {
    const migrated = VersionedSpecification.apply(
      { source, stage: Stage },
      migration,
      advance,
    );
    return Result.map(migrated, (files) => ({ version: Stage.to, files }));
  },
} as const;
