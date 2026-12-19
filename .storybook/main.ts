import { fileURLToPath } from "node:url";
import type { StorybookConfig } from "@storybook/react-vite";
import { mergeConfig } from "vite";

const config: StorybookConfig = {
  // ここが拾う綴りは `.claude/hooks/lib/ts_sources.py` の `STORY_MARKER` が写している（読む検査と
  // 導出しない理由はそちらに書いてある）。増やすときは向こうも増やす。
  stories: ["../src/**/*.stories.@(ts|tsx)"],
  addons: ["@storybook/addon-a11y", "@storybook/addon-themes"],
  framework: { name: "@storybook/react-vite", options: {} },
  typescript: { reactDocgen: "react-docgen-typescript" },
  async viteFinal(baseConfig) {
    return mergeConfig(baseConfig, {
      resolve: {
        // vite.config.ts と同じ `@/` alias を Storybook でも解決させる。
        // 外部 I/O が必要な部品はここでモックに差し替える。

        alias: [
          {
            find: /^@\//,
            replacement: `${fileURLToPath(new URL("../src", import.meta.url))}/`,
          },
        ],
      },
    });
  },
};

export default config;
