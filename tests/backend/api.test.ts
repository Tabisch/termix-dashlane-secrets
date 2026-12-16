import { describe, expect, it } from "vitest";
import {
  DCLI_VERSION,
  DashlaneApiError,
  getLatestContent,
} from "../../src/backend/dashlane/api.js";
import type { PluginFetch } from "@termix-ssh/plugin-sdk/backend";

const key = {
  login: "me@example.com",
  accessKey: "ACCESSKEY",
  secretKey: "secret",
  masterPassword: "pw",
};

function fakeFetch(response: Response) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetch: PluginFetch = async (url, init) => {
    calls.push({ url, headers: init?.headers ?? {} });
    return response;
  };
  return { fetch, calls };
}

describe("Dashlane API", () => {
  it("sends the headers the Dashlane CLI sends", async () => {
    const { fetch, calls } = fakeFetch(
      new Response(
        JSON.stringify({ data: { transactions: [], timestamp: 1 } }),
        { status: 200 },
      ),
    );
    await getLatestContent(fetch, key);
    expect(calls[0].url).toBe(
      "https://api.dashlane.com/v1/sync/GetLatestContent",
    );
    const headers = calls[0].headers;
    expect(headers["user-agent"]).toBe(
      `Dashlane CLI v${DCLI_VERSION} (Termix Dashlane plugin)`,
    );
    expect(JSON.parse(headers["dashlane-client-agent"])).toMatchObject({
      version: DCLI_VERSION,
      platform: "server_cli",
      partner: "dashlane",
    });
    expect(headers.Authorization).toMatch(/^DL1-HMAC-SHA256 /);
    expect(headers.host).toBeUndefined();
  });

  it("says who blocked a request that got an HTML page back", async () => {
    const { fetch } = fakeFetch(
      new Response(
        "<html><head><title>Attention Required! | Cloudflare</title></head><body>blocked</body></html>",
        {
          status: 403,
          headers: { server: "cloudflare", "cf-ray": "8abc123-FRA" },
        },
      ),
    );
    const error = await getLatestContent(fetch, key).catch((e) => e);
    expect(error).toBeInstanceOf(DashlaneApiError);
    expect(error.code).toBe("dashlane_blocked");
    expect(error.status).toBe(403);
    expect(error.message).toContain("Dashlane answered 403 with a page");
    expect(error.message).toContain("cloudflare, ray 8abc123-FRA");
    expect(error.message).toContain("Attention Required! | Cloudflare");
    expect(error.message).toContain("blocked before it reached Dashlane");
  });

  it("keeps a plain text body short", async () => {
    const { fetch } = fakeFetch(new Response("x".repeat(500), { status: 502 }));
    const error = await getLatestContent(fetch, key).catch((e) => e);
    expect(error.message).toContain("x".repeat(157) + "...");
    expect(error.message).not.toContain("x".repeat(158));
    expect(error.message).toContain("answered instead of Dashlane");
  });

  it("still reads Dashlane's own JSON errors", async () => {
    const { fetch } = fakeFetch(
      new Response(
        JSON.stringify({
          errors: [{ code: "invalid_authentication", message: "Nope" }],
        }),
        { status: 403 },
      ),
    );
    const error = await getLatestContent(fetch, key).catch((e) => e);
    expect(error.message).toBe("Nope");
    expect(error.code).toBe("invalid_authentication");
  });
});
