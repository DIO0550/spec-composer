import { VersionedSpecification } from "@/infra/__tests__/versioned-specification";

/** v2 から v3 への移行。 */
export const MigrationV2ToV3 = VersionedSpecification.createStage({
  from: 2,
  to: 3,
});
export type MigrationV2ToV3 = ReturnType<typeof MigrationV2ToV3.create>;
