import {
  type AdvanceVersion as Advance,
  type StageFailure as Failure,
  VersionedSpecification as Specification,
} from "@/infra/versioned-specification";

export type { SpecificationFiles } from "@/infra/versioned-specification";

export const TestVersions = [1, 2, 3] as const;
export type SpecificationV1 = Specification<1>;
export type SpecificationV2 = Specification<2>;
export type SpecificationV3 = Specification<3>;
export type AdvanceVersion = Advance<typeof TestVersions>;
export type StageFailure = Failure<typeof TestVersions>;
export const VersionedSpecification = Specification.forVersions(TestVersions);
