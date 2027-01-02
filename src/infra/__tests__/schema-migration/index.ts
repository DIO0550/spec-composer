import { TestVersions } from "@/infra/__tests__/versioned-specification";
import { SchemaMigration as Migration } from "@/infra/schema-migration";

export type SchemaMigration = Migration<typeof TestVersions>;
export const SchemaMigration = Migration.forVersions(TestVersions);
