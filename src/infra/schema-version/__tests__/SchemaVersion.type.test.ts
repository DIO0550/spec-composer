import { expectTypeOf, test } from "vitest";
import type { SchemaVersion } from "@/infra/__tests__/schema-version";
import type { None, Some } from "@/utils/option";

type Decision = ReturnType<typeof SchemaVersion.fromRoot>;
type Diagnostic = Extract<Decision, { error: unknown }>["error"];

test("読込可能な版は現行と移行対象を区別できる", () => {
  expectTypeOf<
    Extract<Decision, { value: unknown }>["value"]["kind"]
  >().toEqualTypeOf<"current" | "migration">();
});

test("版を判別できないときは宣言行を持たない", () => {
  expectTypeOf<
    Extract<Diagnostic, { kind: "unknown" }>["line"]
  >().toEqualTypeOf<None>();
});

test("不正な版と未対応の版には宣言行が必ずある", () => {
  expectTypeOf<
    Extract<Diagnostic, { kind: "invalid" }>["line"]
  >().toEqualTypeOf<Some<number>>();
  expectTypeOf<
    Extract<Diagnostic, { kind: "unsupported" }>["line"]
  >().toEqualTypeOf<Some<number>>();
});
