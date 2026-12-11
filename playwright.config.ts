import { defineConfig } from "@playwright/test";

// Runtimes that ship a system Chromium instead of the Playwright-managed
// bundle can point at it through this variable; CI installs the managed one.
const systemChromium = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

// Some images pair a system Chromium with a read-only $HOME, which crashes
// Chromium's crash handler before the first page opens; keep its state on
// writable storage in that case.
const systemChromiumEnv =
  systemChromium === undefined
    ? undefined
    : {
        ...process.env,
        HOME: "/tmp",
        XDG_CONFIG_HOME: "/tmp/chromium-config",
        XDG_CACHE_HOME: "/tmp/chromium-cache",
      };

export default defineConfig({
  testDir: "./tests/e2e",
  // The city builds under software GL (SwiftShader); generous timeouts keep
  // slow first frames from reading as failures.
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:4173/demo-website-repo/",
    viewport: { width: 1600, height: 900 },
    launchOptions: {
      args: [
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--enable-unsafe-swiftshader",
      ],
      ...(systemChromium === undefined
        ? {}
        : { executablePath: systemChromium, env: systemChromiumEnv }),
    },
  },
  webServer: {
    command: "npm run preview -- --host 127.0.0.1 --port 4173 --strictPort",
    url: "http://127.0.0.1:4173/demo-website-repo/",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
