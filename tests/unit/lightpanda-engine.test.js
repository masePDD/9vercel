import { describe, it, expect, afterEach } from "vitest";
import { isLightpandaEnabled } from "../../open-sse/services/lightpanda.js";

const KEYS = ["LIGHTPANDA_CDP_ENDPOINT", "LIGHTPANDA_BIN", "NINEROUTER_LIGHTPANDA", "NINEROUTER_BROWSER_POOL"];
afterEach(() => { for (const k of KEYS) delete process.env[k]; });

describe("lightpanda engine opt-in", () => {
  it("is disabled by default", () => {
    expect(isLightpandaEnabled()).toBe(false);
  });
  it("enables via CDP endpoint, binary path, or download flag", () => {
    process.env.LIGHTPANDA_CDP_ENDPOINT = "http://127.0.0.1:9222";
    expect(isLightpandaEnabled()).toBe(true);
    delete process.env.LIGHTPANDA_CDP_ENDPOINT;
    process.env.LIGHTPANDA_BIN = "/usr/local/bin/lightpanda";
    expect(isLightpandaEnabled()).toBe(true);
    delete process.env.LIGHTPANDA_BIN;
    process.env.NINEROUTER_LIGHTPANDA = "1";
    expect(isLightpandaEnabled()).toBe(true);
  });
  it("stays disabled when the browser pool is off", () => {
    process.env.NINEROUTER_LIGHTPANDA = "1";
    process.env.NINEROUTER_BROWSER_POOL = "off";
    expect(isLightpandaEnabled()).toBe(false);
  });
});
