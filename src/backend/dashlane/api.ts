import { postRequestAPI } from "@dashlane/apiconnect-worker";
import type { PluginFetch } from "@termix-ssh/plugin-sdk/backend";
import type { DeviceKey } from "./device-key.js";

/**
 * The app keys Dashlane gave the Dashlane CLI. Service device keys are made
 * by `dcli devices register`, so they belong to that app, and requests signed
 * with them have to carry its keys. They are public in the CLI's source
 * (src/requestApi.ts) and are not a secret of this plugin.
 */
const DCLI_APP_KEYS = {
  appAccessKey: "HB9JQATDY6Y62JYKT7KXBN4C7FH8HKC5",
  appSecretKey:
    "boUtXxmDgLUtNFaigCMQ3+u+LAx0tg1ePAUE13nkR7dto+Zwq1naOHZTwbxxM7iL",
};

/**
 * The Dashlane CLI release whose client this plugin presents itself as. The
 * keys above belong to the CLI, and Dashlane's API gateway refuses requests
 * signed with them that don't say which CLI build sent them: it answers 403
 * with an HTML page instead of a JSON error. Bump it when the CLI's own
 * version (src/cliVersion.ts) moves far ahead.
 */
export const DCLI_VERSION = "6.2649.1";

export const USER_AGENT = `Dashlane CLI v${DCLI_VERSION} (Termix Dashlane plugin)`;

/** The `dashlane-client-agent` header the CLI sends with every request. */
export function clientAgent(): string {
  return JSON.stringify({
    version: DCLI_VERSION,
    platform: "server_cli",
    osversion: `${process.platform}-${process.arch}`,
    partner: "dashlane",
  });
}

export interface VaultTransaction {
  identifier: string;
  type: string;
  action: "BACKUP_EDIT" | "BACKUP_REMOVE" | string;
  /** Base64 encrypted payload, for BACKUP_EDIT. */
  content?: string;
}

export interface LatestContent {
  transactions: VaultTransaction[];
  timestamp: number;
}

export class DashlaneApiError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "DashlaneApiError";
  }
}

/**
 * After Dashlane's firewall blocks a request, every request is held back for
 * a while. Termix resolves `dashlane://` references each time a host is used,
 * and host metrics do that every few seconds, so without this a block turns
 * into a stream of retries that keeps the firewall blocking. The wait starts
 * at 5 minutes and doubles up to an hour while blocks go on. Cloudflare
 * blocks by IP address, so this is shared by every user of this server.
 */
export class BlockCooldown {
  static readonly FIRST_MS = 5 * 60_000;
  static readonly MAX_MS = 60 * 60_000;
  private until = 0;
  private waitMs = 0;
  private lastError?: DashlaneApiError;

  constructor(private readonly now: () => number = Date.now) {}

  /** Throws the last block's error while the wait runs. */
  check(): void {
    if (!this.lastError || this.now() >= this.until) return;
    const at = new Date(this.until).toISOString().slice(11, 16);
    throw new DashlaneApiError(
      `${this.lastError.message}. Not asking Dashlane again before ${at} UTC`,
      this.lastError.code,
      this.lastError.status,
    );
  }

  blocked(error: DashlaneApiError): void {
    this.waitMs = this.waitMs
      ? Math.min(this.waitMs * 2, BlockCooldown.MAX_MS)
      : BlockCooldown.FIRST_MS;
    this.until = this.now() + this.waitMs;
    this.lastError = error;
  }

  reached(): void {
    this.until = 0;
    this.waitMs = 0;
    this.lastError = undefined;
  }
}

export const blockCooldown = new BlockCooldown();

async function requestUserApi<T>(
  fetch: PluginFetch,
  key: DeviceKey,
  path: string,
  payload: Record<string, unknown>,
): Promise<T> {
  blockCooldown.check();
  const response = await postRequestAPI<Response>({
    path: `v1/${path}`,
    payload,
    userAgent: USER_AGENT,
    authentication: {
      type: "userDevice",
      login: key.login,
      accessKey: key.accessKey,
      secretKey: key.secretKey,
      ...DCLI_APP_KEYS,
    },
    requestFunction: async ({ method, url, json, headers }) => {
      // Host is not a signed header, and fetch sets it from the URL.
      const { host: _host, ...rest } = headers;
      return fetch(url, {
        method,
        // dashlane-client-agent is one of the unsigned headers Dashlane allows.
        headers: { ...rest, "dashlane-client-agent": clientAgent() },
        // The signature covers JSON.stringify of this same object.
        body: JSON.stringify(json),
        timeoutMs: 60_000,
      });
    },
  });

  const body = await response.text();
  let parsed: { data?: T; errors?: { code?: string; message?: string }[] };
  try {
    parsed = JSON.parse(body);
  } catch {
    const error = new DashlaneApiError(
      notJsonMessage(response, body),
      "dashlane_blocked",
      response.status,
    );
    blockCooldown.blocked(error);
    throw error;
  }
  if (response.status === 429) {
    const error = new DashlaneApiError(
      "Dashlane answered 429: too many requests",
      "dashlane_blocked",
      429,
    );
    blockCooldown.blocked(error);
    throw error;
  }
  // Dashlane's API itself answered, so the firewall let the request through.
  blockCooldown.reached();
  if (!response.ok || parsed.errors?.length) {
    const first = parsed.errors?.[0];
    throw new DashlaneApiError(
      first?.message || `Dashlane answered ${response.status}`,
      first?.code,
      response.status,
    );
  }
  return parsed.data as T;
}

/**
 * A non-JSON answer never comes from Dashlane's API itself, which always
 * answers JSON, but from something in front of it: Dashlane's gateway or
 * firewall, or a proxy between Termix and the internet. Say which one, so
 * the person can tell a block by Dashlane from one by their own network.
 */
export function notJsonMessage(response: Response, body: string): string {
  const parts = [`Dashlane answered ${response.status} with a page, not data`];
  const by = [
    response.headers.get("server"),
    response.headers.get("cf-ray") && `ray ${response.headers.get("cf-ray")}`,
    response.headers.get("x-amz-cf-id") && "CloudFront",
  ].filter(Boolean);
  if (by.length) parts[0] += ` (from ${by.join(", ")})`;
  const text = pageText(body);
  if (text) parts.push(`it says: ${text}`);
  parts.push(
    response.status === 403 || response.status === 407
      ? "the request was blocked before it reached Dashlane, by Dashlane's firewall or by a proxy between Termix and api.dashlane.com"
      : "something between Termix and api.dashlane.com answered instead of Dashlane",
  );
  return parts.join("; ");
}

/** The title of an HTML page, or the start of its text, kept short. */
function pageText(body: string): string {
  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(body)?.[1];
  const text = (title ?? body)
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > 160 ? `${text.slice(0, 157)}...` : text;
}

/** Every transaction in the personal vault. Timestamp 0 means "from the start". */
export function getLatestContent(
  fetch: PluginFetch,
  key: DeviceKey,
): Promise<LatestContent> {
  return requestUserApi<LatestContent>(fetch, key, "sync/GetLatestContent", {
    timestamp: 0,
    needsKeys: false,
    teamAdminGroups: false,
    transactions: [],
  });
}
