import {
  type AdvanceVersion,
  type SpecificationV2,
  type SpecificationV3,
  type StageFailure,
  VersionedSpecification,
} from "@/domains/specification/versioned-specification";
import type { Option } from "@/utils/option";
import { Result } from "@/utils/result";

const Stage = { from: 2, to: 3 } as const;
const create = VersionedSpecification.createRule<SpecificationV2>;

/** v2 を受け取り、検証を経て v3 に進める移行規則。 */
export type MigrationV2ToV3 = ReturnType<typeof create>;

/** v2 から v3 への移行。 */
export const MigrationV2ToV3 = {
  create,

  /**
   * v2 の一式を v3 に移行する。
   *
   * @param source 移行元の一式
   * @param migration この段階に登録された移行規則
   * @param advance 原文保全と検証を経て版を進める操作
   * @returns v3 の一式。未登録または移行失敗時は段階と原因
   */
  migrate(
    source: SpecificationV2,
    migration: Option<MigrationV2ToV3>,
    advance: AdvanceVersion,
  ): Result<SpecificationV3, StageFailure> {
    const migrated = VersionedSpecification.apply(
      { source, stage: Stage },
      migration,
      advance,
    );
    return Result.map(migrated, (files) => ({ version: Stage.to, files }));
  },
} as const;
