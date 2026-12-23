import path from "node:path";
import { compileSingleModule } from "./codegen.js";
import { HPIXEL_RUNTIME_JS } from "./runtime.js";

export interface VitePluginLike {
  name: string;
  enforce?: "pre" | "post";
  resolveId?(id: string): string | null | undefined;
  load?(id: string): string | null | undefined;
  transform?(code: string, id: string): { code: string; map?: unknown } | null | undefined;
}

const VIRTUAL_RUNTIME_ID = "hpixel/runtime";
const RESOLVED_RUNTIME_ID = "\0hpixel/runtime";

/**
 * Vite plugin allowing `.hp` components and stores to be imported directly in Vite apps.
 *
 * Example `vite.config.ts`:
 * ```ts
 * import { defineConfig } from "vite";
 * import { hpixelPlugin } from "hpixel/vite";
 * export default defineConfig({ plugins: [hpixelPlugin()] });
 * ```
 */
export function hpixelPlugin(): VitePluginLike {
  return {
    name: "vite-plugin-hpixel",
    enforce: "pre",

    resolveId(id: string) {
      if (id === VIRTUAL_RUNTIME_ID) {
        return RESOLVED_RUNTIME_ID;
      }
      return null;
    },

    load(id: string) {
      if (id === RESOLVED_RUNTIME_ID) {
        return HPIXEL_RUNTIME_JS;
      }
      return null;
    },

    transform(code: string, id: string) {
      const cleanId = id.split("?")[0] ?? id;
      if (!cleanId.endsWith(".hp")) return null;

      const result = compileSingleModule(code, path.resolve(cleanId), {
        runtimeImport: VIRTUAL_RUNTIME_ID,
        hmr: true,
      });

      const errors = result.diagnostics.filter((d) => d.severity === "error");
      if (errors.length > 0) {
        throw new Error(
          errors.map((e) => `${e.file}:${e.line}:${e.col} [${e.code}] ${e.message}`).join("\n")
        );
      }

      return {
        code: result.js,
        map: result.sourceMap,
      };
    },
  };
}

export default hpixelPlugin;
