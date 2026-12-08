import { defineConfig } from "oxlint";

import preset from "./.ropes/configs/oxlint.ts";

export default defineConfig({ extends: [preset] });
