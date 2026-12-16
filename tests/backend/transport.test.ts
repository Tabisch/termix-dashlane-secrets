import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { url: URL; options: Record<string, unknown>; body?: string }[] =
  [];
let answer: {
  status: number;
  headers: Record<string, string | string[]>;
  body: string;
};

vi.mock("node:https", () => ({
  request: (
    url: URL,
    options: Record<string, unknown>,
    onResponse: (res: EventEmitter) => void,
  ) => {
    const req = new EventEmitter() as EventEmitter & {
      end: (body?: string) => void;
      destroy: (error: Error) => void;
    };
    req.destroy = (error) => req.emit("error", error);
    req.end = (body) => {
      calls.push({ url, options, body });
      const res = Object.assign(new EventEmitter(), {
        statusCode: answer.status,
        headers: answer.headers,
      });
      onResponse(res);
      res.emit("data", Buffer.from(answer.body));
      res.emit("end");
    };
    return req;
  },
}));

const { httpsFetch } = await import("../../src/backend/dashlane/transport.js");

describe("httpsFetch", () => {
  beforeEach(() => {
    calls.length = 0;
    answer = { status: 200, headers: {}, body: "" };
  });

  it("sends the request with node:https and returns a Response", async () => {
    answer = {
      status: 403,
      headers: {
        "content-type": "application/json",
        "set-cookie": ["a=1", "b=2"],
      },
      body: '{"errors":[]}',
    };
    const response = await httpsFetch(
      "https://api.dashlane.com/v1/sync/GetLatestContent",
      {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": "ua" },
        body: "{}",
        timeoutMs: 60_000,
      },
    );
    expect(calls[0].url.href).toBe(
      "https://api.dashlane.com/v1/sync/GetLatestContent",
    );
    expect(calls[0].options).toMatchObject({
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "ua" },
      timeout: 60_000,
    });
    expect(calls[0].body).toBe("{}");
    expect(response.status).toBe(403);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(await response.text()).toBe('{"errors":[]}');
  });

  it("reaches no other host", async () => {
    await expect(httpsFetch("https://example.com/")).rejects.toThrow(
      "Only https://api.dashlane.com",
    );
    await expect(httpsFetch("http://api.dashlane.com/")).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});
