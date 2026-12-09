import { defineConfig } from "oxlint";

import preset from "./.ropes/generated/oxlint.ts";

export default defineConfig({ extends: [preset] });
