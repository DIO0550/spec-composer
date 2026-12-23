import { expectTypeOf, test } from "vitest";
import type { SchemaMigration } from "../index";

test("移行失敗時は一式と差分を取得できない", () => {
  type Failure = Extract<
    ReturnType<typeof SchemaMigration.preview>,
    { error: unknown }
  >["error"];
  expectTypeOf<
    Extract<Failure, { files: unknown } | { changes: unknown }>
  >().toBeNever();
});
