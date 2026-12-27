#!/usr/bin/env node
// Run the Playwright suite from the repo root.
// On this Linux workspace WebKit needs local fallback libraries because the
// browser bundle was installed without sudo system packages. If the fallback
// directory exists, expose it to the browser process automatically; otherwise
// behave like a normal `playwright test` invocation (install deps normally on
// a fresh machine with `sudo npx playwright install-deps webkit chromium`).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = { ...process.env };
const fallbackRoot = "/tmp/opencode/pw-deps/root";
const fallbackLibs = [
  path.join(fallbackRoot, "usr/lib/x86_64-linux-gnu"),
  path.join(fallbackRoot, "lib/x86_64-linux-gnu"),
].filter((dir) => fs.existsSync(dir));

if (fallbackLibs.length > 0) {
  env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
  env.LD_LIBRARY_PATH = [...fallbackLibs, env.LD_LIBRARY_PATH].filter(Boolean).join(":");
}

const cli = path.join(repoRoot, "node_modules/@playwright/test/cli.js");
const config = path.join(repoRoot, "e2e/playwright.config.mjs");
const result = spawnSync(
  process.execPath,
  [cli, "test", "--config", config, ...process.argv.slice(2)],
  { cwd: repoRoot, env, stdio: "inherit" },
);
if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
