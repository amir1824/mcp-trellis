import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMcpApp } from "../../../src/app.js";
import type { ClientName } from "../../../src/clients.js";
import { authMethodsFor, hasDynamicClient, redirectUrisFor } from "../../../src/clients.js";
import type { MintAccessTokenInput, OAuthAuditEntry } from "../../../src/oauth/types.js";
import { expectJson, jsonRpc } from "../../helpers/http.js";
import { accessToken } from "../../helpers/oauth.js";
import { DEFAULT_ORIGIN } from "../../helpers/target.js";

const AGENT_CALLBACK = "https://agent.meta.ai/api/hatch/oauth/callback";
const MUSE_AGENT_CALLBACK = "https://muse.ai/api/hatch/oauth/callback";
const MUSE_CONNECT_CALLBACK = "https://muse.ai/connect/oauth-callback";

const appFor = (clients: ClientName[]) => {
  const audits: OAuthAuditEntry[] = [];
  const mints: MintAccessTokenInput[] = [];
  const app = createMcpApp<{ userId: string }>({
    serverInfo: { name: "muse-test", version: "1.0.0" },
    clients,
    allowInMemoryCodeStore: true,
    tools: [
      {
        name: "whoami",
        description: "Who is calling",
        inputSchema: { type: "object", properties: {} },
        scope: "mcp",
        handler: async (ctx) => ctx.userId,
      },
    ],
    context: (_req, principal) => ({ userId: principal?.id ?? "anonymous" }),
    auth: {
      codeSecret: "muse-test-code-secret-value-32-characters-long",
      resolveUser: async () => ({ id: "u1" }),
      loginUrl: () => "/login",
      mintAccessToken: async (input) => {
        mints.push(input);
        return { accessToken: "muse-token", expiresIn: 3600, scope: input.scope };
      },
      verifyToken: async () => ({
        userId: "u1",
        scopes: ["mcp"],
        audience: `${DEFAULT_ORIGIN}/mcp`,
      }),
      audit: (entry) => void audits.push(entry),
    },
  });
  return { app, audits, mints };
};

type App = ReturnType<typeof appFor>["app"];

const register = (app: App, redirectUri: string): Promise<Response> =>
  app.fetch(
    new Request(`${DEFAULT_ORIGIN}/mcp/oauth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Muse",
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: "none",
      }),
    }),
  );

const registeredStatus = async (redirectUri: string): Promise<number> =>
  (await register(appFor(["muse"]).app, redirectUri)).status;

describe("the muse client profile", () => {
  it("lists Muse's three hosted callbacks", () => {
    assert.deepEqual(redirectUrisFor(["muse"]), [
      AGENT_CALLBACK,
      MUSE_AGENT_CALLBACK,
      MUSE_CONNECT_CALLBACK,
    ]);
  });

  it("registers dynamically as a public client", () => {
    assert.equal(hasDynamicClient(["muse"]), true);
    assert.deepEqual(authMethodsFor(["muse"]), ["none"]);
  });
});

describe("registering Muse's callbacks", () => {
  it("accepts the agent.meta.ai callback", async () => {
    assert.equal(await registeredStatus(AGENT_CALLBACK), 201);
  });

  it("accepts the muse.ai agent callback", async () => {
    assert.equal(await registeredStatus(MUSE_AGENT_CALLBACK), 201);
  });

  it("accepts the muse.ai connect page callback", async () => {
    assert.equal(await registeredStatus(MUSE_CONNECT_CALLBACK), 201);
  });

  it("refuses a sibling path on the same host", async () => {
    assert.equal(await registeredStatus(`${MUSE_CONNECT_CALLBACK}/other`), 400);
  });

  it("refuses a subdomain of muse.ai", async () => {
    assert.equal(await registeredStatus("https://app.muse.ai/connect/oauth-callback"), 400);
  });

  it("refuses a host that only starts like muse.ai", async () => {
    assert.equal(await registeredStatus("https://muse.ai.evil.test/connect/oauth-callback"), 400);
  });

  it("refuses the callback over http", async () => {
    assert.equal(await registeredStatus("http://muse.ai/connect/oauth-callback"), 400);
  });

  it("refuses the callback with a query added", async () => {
    assert.equal(await registeredStatus(`${MUSE_CONNECT_CALLBACK}?next=evil`), 400);
  });

  it("refuses it when the app does not name muse", async () => {
    const { app, audits } = appFor(["claude", "codex"]);

    const response = await register(app, MUSE_CONNECT_CALLBACK);

    assert.equal(response.status, 400);
    assert.deepEqual(audits, [
      {
        event: "register_rejected",
        reason: `no allowed redirect_uris: ${MUSE_CONNECT_CALLBACK}`,
      },
    ]);
  });
});

describe("a Muse connection from registration to a tool call", () => {
  it("connects while asking for offline_access, and is granted only the server's scope", async () => {
    const { app, audits, mints } = appFor(["claude", "muse"]);
    const { client_id: clientId } = await expectJson<{ client_id: string }>(
      await register(app, MUSE_CONNECT_CALLBACK),
      201,
    );

    const granted = await accessToken(app, {
      clientId,
      redirectUri: MUSE_CONNECT_CALLBACK,
      scope: "mcp offline_access",
    });
    const call = await jsonRpc(
      app,
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "whoami", arguments: {} } },
      granted.accessToken,
    );

    const body = await expectJson<{ result: { content: unknown } }>(call, 200);
    assert.deepEqual(body.result.content, [{ type: "text", text: "u1" }]);
    assert.equal(granted.scope, "mcp");
    assert.deepEqual(
      mints.map(({ scope, redirectUri }) => ({ scope, redirectUri })),
      [{ scope: "mcp", redirectUri: MUSE_CONNECT_CALLBACK }],
    );
    assert.deepEqual(audits, []);
  });
});
