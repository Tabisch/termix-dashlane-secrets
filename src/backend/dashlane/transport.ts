import { request } from "node:https";
import type { PluginFetch } from "@termix-ssh/plugin-sdk/backend";

export const DASHLANE_HOST = "api.dashlane.com";

/**
 * Sends Dashlane's requests with node:https instead of ctx.fetch.
 *
 * Cloudflare in front of api.dashlane.com answers every request made with
 * Node's fetch (undici), which ctx.fetch uses, with an "Attention Required!"
 * page, whatever the headers. The same request through node:https, which the
 * Dashlane CLI uses (via got), reaches the API. Only the fixed host
 * api.dashlane.com is ever called this way, so ctx.fetch's SSRF guard has
 * nothing to guard here. Needs the network:sockets capability.
 */
export const httpsFetch: PluginFetch = (url, init = {}) => {
  const target = new URL(url);
  if (target.protocol !== "https:" || target.hostname !== DASHLANE_HOST) {
    return Promise.reject(
      new Error(`Only https://${DASHLANE_HOST} is reached this way`),
    );
  }
  return new Promise<Response>((resolve, reject) => {
    const req = request(
      target,
      {
        method: init.method ?? "GET",
        headers: init.headers,
        timeout: init.timeoutMs ?? 30_000,
        signal: init.signal,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("error", reject);
        res.on("end", () => {
          const headers = new Headers();
          for (const [name, value] of Object.entries(res.headers)) {
            if (value === undefined) continue;
            for (const v of Array.isArray(value) ? value : [value]) {
              headers.append(name, v);
            }
          }
          const status = res.statusCode ?? 502;
          resolve(
            new Response(
              status === 204 || status === 304 ? null : Buffer.concat(chunks),
              { status, headers },
            ),
          );
        });
      },
    );
    req.on("timeout", () =>
      req.destroy(new Error(`${DASHLANE_HOST} did not answer in time`)),
    );
    req.on("error", reject);
    req.end(init.body);
  });
};

/**
 * How Dashlane is reached. Tests swap in their fake servers here, because
 * the mock ctx's fetch is not what the plugin uses for Dashlane.
 */
export const dashlaneTransport: { fetch: PluginFetch } = { fetch: httpsFetch };
