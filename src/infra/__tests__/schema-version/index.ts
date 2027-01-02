import { TestVersions } from "@/infra/__tests__/versioned-specification";
import { SchemaVersion as Version } from "@/infra/schema-version";

export const SchemaVersion = Version.forVersions(TestVersions);
