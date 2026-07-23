import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      "scripts/validate-env.js",
      // Metro config is CommonJS by requirement (Expo loads it with require()).
      "apps/mobile/metro.config.js",
      // Python virtualenv ships JS assets (e.g. sklearn's repr HTML) — not ours.
      "ml/.venv/**",
    ],
  },
];

export default eslintConfig;
