import { VersionedSpecification } from "@/infra/__tests__/versioned-specification";

/** v1 から v2 への移行。 */
export const MigrationV1ToV2 = VersionedSpecification.createStage({
  from: 1,
  to: 2,
});
export type MigrationV1ToV2 = ReturnType<typeof MigrationV1ToV2.create>;
