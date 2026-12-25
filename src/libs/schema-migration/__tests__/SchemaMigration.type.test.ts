import { expectTypeOf, test } from "vitest";
import type { previewSchemaMigration } from "../index";

test("移行失敗時は一式と差分を取得できない", () => {
  type Failure = Extract<
    ReturnType<typeof previewSchemaMigration>,
    { error: unknown }
  >["error"];
  expectTypeOf<
    Extract<Failure, { files: unknown } | { changes: unknown }>
  >().toBeNever();
});
