import { defineConfig } from "@flue/runtime/config";

export default defineConfig({
  target: "node",
  app: "./src/app.ts",
  db: "./src/db.ts",
  agents: "./src/agents/*.ts",
  providers: ["amazon-bedrock"],
});
