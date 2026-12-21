import { expectTypeOf, test } from "vitest";
import type { YamlReference } from "../index";

test("参照を解決できるキーは src、stateSrc、expirySrc、source に限られる", () => {
  expectTypeOf<typeof YamlReference.resolve>()
    .parameter(0)
    .toHaveProperty("key")
    .toEqualTypeOf<"src" | "stateSrc" | "expirySrc" | "source">();
});

test("資料名にはファイルのパスがない", () => {
  expectTypeOf<Extract<YamlReference, { kind: "source" }>>().not.toHaveProperty(
    "path",
  );
});
