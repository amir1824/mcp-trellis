# Guide

Architecture, clients, ports, consent, tools and multi-tenant setup. For a working
minimal server, start from the [README](../README.md); the reference example is
[`examples/project-desk`](../examples/project-desk/). Options, routes and exports:
[reference.md](reference.md). Guarantees and threat model: [security.md](security.md).

[Architecture](#how-it-fits-together) · [Clients](#clients) · [Recipes](#recipes) ·
[Compose the primitives](#advanced-compose-the-primitives) ·
[Ports](#ports--what-you-implement) · [Consent](#consent) ·
[Tool registry](#tool-registry) · [Multi-tenant](#multi-tenant-saas-connectors)

## How it fits together

`createMcpApp` wires two pieces and routes each request to one of them:

![Architecture: connector → edge → OAuth or MCP → your ports](diagrams/architecture.svg)

Typical first-connection path:

![Sequence: OAuth authorize and token, then MCP tool call](diagrams/first-connection.svg)

You touch this routing only if you skip `createMcpApp`: see
[Advanced: compose the primitives](#advanced-compose-the-primitives).

## Clients

Name the connector clients you serve. Each name is a preset (callback URIs and
token-endpoint auth methods), not an allowlist: see
[Locking down who can register](#locking-down-who-can-register).

| Client | Registration | Token endpoint auth | Notes |
|--------|--------------|---------------------|-------|
| `claude` | Dynamic (DCR), public + PKCE | `none` | Claude Custom Connectors callback is allowlisted for you |
| `gemini` | **Pre-registered**, confidential | `client_secret_basic`, `client_secret_post` | Gemini Enterprise is registered with your org's IdP — supply `auth.clientStore` |
| `codex` | OAuth 2.1 per MCP auth spec, public + PKCE | `none` | ChatGPT / Codex share one connector contract |
| `muse` | Dynamic (DCR), public + PKCE | `none` | Meta Muse custom connectors. Three hosted callbacks are allowlisted: one on `agent.meta.ai`, two on `muse.ai`. Not yet verified against a live Muse account |

```ts
createMcpApp({
  clients: ["claude", "gemini"],
  auth: {
    // …
    clientStore: {
      get: async (clientId) => lookupClient(clientId),
      verifySecret: async (clientId, presented) =>
        checkSecret(clientId, presented),
    },
  },
});
```

Naming a pre-registered client without a `clientStore` throws at construction
rather than failing at the first token exchange. Secret storage and comparison
stay in your `clientStore` — the library never sees or persists credentials.

Naming only pre-registered clients (`clients: ["gemini"]`, no `claude`,
`codex` or `muse`) sets `allowUnregisteredClients: false`: `/register` is unmounted
and dropped from AS metadata, unknown ids are rejected with
`unauthorized_client` at `authorize` and `invalid_client` at `token` and
`revoke`. Naming `claude`, `codex` or `muse` alongside `gemini` reopens
dynamic registration.

### Locking down who can register

With `claude`, `codex` or `muse` in `clients`, `/register` accepts any client whose
`redirect_uris` pass the redirect policy, and loopback redirects
(`http://127.0.0.1` and `http://[::1]`, any port) are allowed by default. The user
still sees the consent screen, but `clients: ["claude"]` does not refuse other
clients. To accept only the presets, set `allowLoopback: false` and leave
`extraRedirectUris` empty, so only the named clients' callbacks pass. Native and CLI
clients that redirect to loopback then stop working, so check that first. This does not
narrow CIMD clients (`cimd: true`): a CIMD document lists its own redirect URIs, and they
are accepted as written.

## Recipes

`createMcpApp` returns an object with a plain `fetch(Request)`, so it mounts anywhere:

```ts
// Cloudflare Worker
export default { fetch: (req: Request, env: Env) => buildApp(env).fetch(req) };

// Next.js App Router: see examples/nextjs-saas/
export const GET = (req: Request) => app.fetch(req);
export const POST = (req: Request) => app.fetch(req);
export const OPTIONS = (req: Request) => app.fetch(req);

// Node: http.createServer, Express, Cloud Run
import { asNodeHandler } from "mcp-trellis/node";
export const mcp = asNodeHandler(app, { origin: process.env.MCP_PUBLIC_ORIGIN! });
```

Also route `/.well-known/*` and `/mcp/oauth/*` to the same app. The Node bridge reads
the request stream when `req.body` is absent, so raw `http.createServer` needs no body parser.
Runnable: [`examples/http-server.ts`](../examples/http-server.ts) (set `MCP_SECRET`, for
example from `openssl rand -base64 32`, then `npx tsx examples/http-server.ts`).

## Advanced: compose the primitives

Skip `createMcpApp` to own the routing. In a Next.js route, call `oauth.tryHandle(req)` first and then `handler.fetch(req)`, as below.

```ts
import { createMcpHandler, createToolRegistry, parseBearer } from "mcp-trellis";
import { createOAuthRouter } from "mcp-trellis/oauth";

type Ctx = { userId: string };
type Env = { OAUTH_CODE_SECRET: string };

const registry = createToolRegistry<Ctx>([
  {
    name: "ping_db",
    description: "Health check",
    inputSchema: { type: "object", properties: {} },
    scope: "read",
    handler: async () => "ok",
  },
]);

const handler = createMcpHandler<Ctx>({
  registry,
  serverInfo: { name: "my-app", version: "1.0.0" },
  instructions: "Tools available to authenticated clients.",
  wwwAuthenticate: (req) => ({
    realm: "my-app",
    resourceMetadataUrl: `${new URL(req.url).origin}/.well-known/oauth-protected-resource/mcp`,
  }),
  ports: {
    authenticate: async (req) => {
      const token = parseBearer(req.headers.get("authorization"));
      if (!token) return null;
      // Reject tokens whose aud ≠ this server's canonical resource.
      return { id: "user-1", scopes: ["read"] };
    },
    context: async (_req, principal) => ({
      userId: principal?.id ?? "",
    }),
  },
});

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const oauth = createOAuthRouter({
      ports: {
        codeSecret: env.OAUTH_CODE_SECRET,
        resolveUser: async () => ({ id: "user-1" }),
        loginUrl: (req, next) =>
          `${new URL(req.url).origin}/login?next=${encodeURIComponent(next)}`,
        mintAccessToken: async ({ userId, resource }) => ({
          // Embed `resource` as the token audience (RFC 8707).
          accessToken: await issueUserToken(userId, { aud: resource }),
          expiresIn: 3600,
          scope: "mcp",
        }),
      },
    });

    const oauthResponse = await oauth.tryHandle(request);
    if (oauthResponse) return oauthResponse;
    if (new URL(request.url).pathname === "/mcp") return handler.fetch(request);
    return new Response("Not found", { status: 404 });
  },
};
```

## Ports — what you implement

Your app plugs into these seams:

![Ports: library calls into your authenticate, context, resolveUser, mintAccessToken](diagrams/ports.svg)

### App (`createMcpApp`)

Prefer `signedTokenAuth({ secret, resolveUser, loginUrl, codeStore })` to fill
`codeSecret` / `mintAccessToken` / `verifyToken` from one secret. The table
below is the advanced port surface when you outgrow the helper.

| Port | Role |
|------|------|
| `verifyToken(token, req)` | Decode a bearer and return `{ userId, scopes, audience, claims? }`, or `null`. **The library compares `audience` against this server's canonical resource** — you cannot forget the check. Optional `claims` are passed to `context` on `principal` |
| `resolveUser`, `loginUrl`, `mintAccessToken`, `codeSecret` | Same as the OAuth ports below |
| `clientStore?` | Pre-registered clients; required for confidential clients like Gemini |
| `refreshAccessToken?` | If set, metadata advertises `refresh_token`. Receives `resource` and optional reduced `scope` — **MUST reject tokens not originally issued for that resource, and any `scope` outside the originally granted set** (see [security.md](security.md)). Return `null` to refuse an unknown or mismatched token. Throw `AccessDeniedError` only after the token is verified and bound to this client and resource, and before you rotate it; both answer `400 invalid_grant` |
| `revokeToken?` | RFC 7009; presence mounts `/revoke` and advertises `revocation_endpoint` |
| `context?`, `audit?` | `context` defaults to `{}`. `audit` is a **unified** sink for MCP and OAuth (`entry.source` is `"mcp"` or `"oauth"`). `auth.audit` overrides OAuth delivery when both are set |

`context`, `audit`, `consent` ([Consent](#consent)) and `defaultScopes` are top-level `createMcpApp` options, not under `auth`: they are policy, not credentials.


### MCP (`createMcpHandler`)

The lower-level handler. Here the audience check is **yours** — prefer
`createMcpApp` unless you need the control. See [security.md](security.md).

| Port | Role |
|------|------|
| `authenticate(req, method, tool?)` | Return `{ id, scopes, claims? }`, or `null` → 401 + `WWW-Authenticate`. **Must reject tokens whose audience is not this server's canonical resource** |
| `context(req, principal)` | Build per-request ctx for tools (DB, env, …). Use `principal?.claims` for tenant / plan / role without re-decoding the bearer |
| `audit?(entry)` | Opt-in **metrics hook**: pass any function to receive tool results **and** auth denials (bad token, missing scope, query-string token, rejected browser Origin, refused protocol version header), plus the 500 path when a host port throws. `entry.method` is `""` for transport-level denials made before parsing (`query_string_token`, `unauthorized`, `origin_not_allowed`). A refused `MCP-Protocol-Version` is `unsupported_protocol_version`, with the version in `entry.protocolVersion`. Other protocol errors (malformed JSON, bad `jsonrpc`, oversized body, batch, a 2026-07-28 `_meta`, `Mcp-Method` or `Mcp-Name` fault) are **not** audited. Throwing from this port never fails the request, and neither does hanging — see `auditTimeoutMs` below. Omit it and the library stays silent |

`auditTimeoutMs` (default 1000ms) races `audit` against a timeout, so a
slow sink can't stall a response past that bound either.

Pass any function to get per-request metrics — do what you want with them
(DB, APM, admin UI). The library never writes to stdout or a store on its
own. `consoleAudit` is only a convenience for local / small deploys;
[`examples/audit-store.ts`](../examples/audit-store.ts) shows a ring buffer and
a DB-shaped sketch:

```ts
import { createMcpApp, consoleAudit } from "mcp-trellis";

createMcpApp({ /* … */, audit: consoleAudit });

// Or your own sink:
createMcpApp({
  /* … */,
  audit: (entry) => {
    // entry.source === "mcp" | "oauth"
    void metrics.record(entry);
  },
});
```

Failures (MCP denials and tool exceptions) go to `console.error` when using
`consoleAudit`; MCP successes and OAuth events go to `console.log`. Entries never carry raw
exceptions or stack traces from your tools, so console output is safe: each
caller-chosen value (`client_id`, tool name, error text) is cut to 200
characters, control and invisible characters are escaped, and a value
containing a space, `=` or a quote is printed as a quoted string, so it cannot
forge a log line or a `key=value` field (`error="Tool execution failed"`,
`reason="secretHash mismatch"`). Host-level failures that reach `audit` carry
the exception's message. For anything beyond stdout, write your own `audit`
function — that is the intended production path; the entries it receives
are not escaped, so escape or parameterize them for your sink.

`wwwAuthenticate` can be a static object or `(req) => …` when the PRM URL depends on origin.

By default `initialize`, `ping`, and notifications are public. Override `publicMethods` if every method must require Bearer. A 2026-07-28 request is anonymous only for `server/discover` unless you list more.

**Browser `Origin`.** MCP Streamable HTTP expects servers to validate the
request `Origin` header. Pass `allowedRequestOrigins` on `createMcpHandler` /
`createMcpApp`. Native connectors omit the header and are admitted. An omitted
allowlist **rejects** any present `Origin` (use `["*"]` only if you mean it).
This is separate from Node Host `allowedOrigins` on `asNodeHandler`.

### OAuth (`createOAuthRouter`)

| Port | Role |
|------|------|
| `codeSecret` | Secret(s) sealing auth codes, consent tickets, and DCR client assertions, and keying `secretHash` (string, `string[]`, or `(req) => string \| string[]`). Pass an array to rotate keys — see [security.md](security.md#rotating-codesecret) |
| `resolveUser` | Consenting user, or `null` → redirect to `loginUrl` |
| `loginUrl` | Where unauthenticated authorize requests go |
| `mintAccessToken` | Issue a **user-bound**, **audience-bound** access token (`resource` is the RFC 8707 URI) — never a shared god token. `redirectUri` is the callback the auth code was bound to, so a self-registered client can be told apart by it (a label, not proof of identity: loopback and CIMD clients pick their own). To refuse a user on purpose (not a tenant member, say), throw `AccessDeniedError`: the client gets `400 invalid_grant` and your message goes to `audit` only. Any other throw is a `500` |
| `refreshAccessToken?` | If set, metadata advertises `refresh_token`; receives `resource` and optional client `scope` (advertised-scope check is library-side). **MUST reject refresh tokens not originally issued for that `resource`, and any `scope` outside the originally granted set** — opaque RT, same pattern as audience. Return `null` to refuse an unknown or mismatched token. Throw `AccessDeniedError` only after the token is verified and bound to this client and resource, and before you rotate it; both answer `400 invalid_grant` |
| `revokeToken?` | If set, mounts `/revoke` and advertises `revocation_endpoint`. Well-formed authenticated revoke → 200 even if the token is unknown; `invalid_request` 400 and `invalid_client` 401 still apply |
| `codeStore?` | Shared single-use jti store for multi-instance (`consume(jti, expMs)`); pruning in-memory default otherwise. Also backs consent-ticket single-use — see below |
| `clientStore?` | Pre-registered clients: `get(clientId)` returns registered redirect URIs and auth method. Two ways to authenticate a confidential client's secret — **prefer `secretHash(clientId)`**: return a stored hash from `hashClientSecret`, and the library compares it with the same constant-time primitive it uses everywhere else; `verifySecret(clientId, presented)` is the fallback when you'd rather compare yourself. Credentials never enter the library either way |
| `audit?` | Opt-in **OAuth-side metrics hook** — mirrors the MCP-side one above. `/token`/`/revoke` collapse every client-auth failure to one generic `invalid_client` (an enumeration-oracle fix — see [security.md](security.md)), and a rejected `codeSecret` surfaces to the caller only as `server_error`. This is where you get the real reason back (`entry.reason`) without handing it to an unauthenticated caller. A refused `/register` is the event `register_rejected`, with the requested redirect URIs in `reason` ([what it holds](reference.md#createmcphandler-options)). An `/authorize` refusal sent back to the client's callback is `authorize_rejected`. Throwing never fails the request |

```ts
import { hashClientSecret } from "mcp-trellis/oauth";

// Once, when you provision a confidential client (e.g. Gemini Enterprise):
const stored = await hashClientSecret(theSecretYouGenerated, codeSecretValue);
// Save `stored` — never the plaintext secret — and return it from
// clientStore.secretHash(clientId) at verify time.
```

Auth codes carry `userId`, `resource`, and the granted `scope`. Clients **must** send `resource` on authorize and token (MCP MUST). Advertised grants come only from the handlers you configure. AS metadata sets `resource_parameter_supported: true`.

**Scope is negotiated:** `authorize` validates the requested `scope` against `scopes` (default `["mcp"]`) and rejects anything outside it with `invalid_scope`. `offline_access` is the exception: some clients add it on their own to ask for a refresh token, so unless you advertise it, it is left out of the grant when it stands beside another scope (at `/authorize` and on refresh) and refused when it stands alone. An omitted `scope` grants `defaultScopes` — which defaults to the full advertised set **only when `scopes` has a single entry**. Once `scopes` names more than one, `createOAuthRouter` throws at construction unless you set `defaultScopes` explicitly: silently granting everything advertised to a client that asked for nothing is exactly the escalation least-privilege scoping exists to prevent. The auth code carries the grant, and `mintAccessToken` receives it — so `ToolDef.scope` and `principal.scopes` sit on a chain that actually reaches the OAuth layer.

**Client authentication:** unknown `client_id`s are public (PKCE only) unless `allowUnregisteredClients` is `false` — then DCR is unmounted, dropped from metadata, and unrecognized ids are rejected (`unauthorized_client` at authorize, `invalid_client` at token and revoke). `createMcpApp` derives the flag from `clients` via `hasDynamicClient`. Separately, `requireRegisteredClients` (default **true**) keeps DCR mounted but rejects any `client_id` that isn't `clientStore`-resolved or a sealed id this server itself issued via `/register` — see [security.md](security.md). Set `requireRegisteredClients: false` only when you intentionally accept invented public ids.

### Consent

`/authorize` never issues a code directly, even for a resolved session — it
renders an approval interstitial and only issues the code once the user
POSTs an explicit approval to `/consent`. This closes a cross-site flow
where an attacker's page could otherwise walk a logged-in visitor through
`/authorize` with an attacker-chosen `client_id` and a loopback
`redirect_uri`, then catch the code on a local listener; PKCE alone does
not stop this, because it proves possession of the verifier, not the
identity of a legitimate client.

| Option (`consent`) | Default | Role |
|---|---|---|
| `render?(input)` | built-in interstitial | Render your own approval page — return any `Response`, or redirect to a route you own. `input.ticket` is the opaque value your form must echo back as `consent_ticket` |
| `appName?` | `"your account"` | Built-in screen only: what the app is asking to reach, as in "is requesting access to Project Desk" |
| `scopeDescriptions?` | none | Built-in screen only: a plain-language line per scope, for example `{ mcp: "Read and change your projects" }`. A scope without an entry shows its name alone |
| `preApprovedClientIds?` | `[]` | Skip the screen for these ids — **only** when `clientStore` actually resolves the id. A DCR or self-invented id is never trusted to pre-approve itself, no matter what's in this list |

**Who the screen says is asking.** The first line is a fact the server controls: the
host a CIMD client's metadata document was served from, otherwise the host of the
redirect URI ("An app on this device (port 9111)" for a loopback redirect); a client resolved from your `clientStore` is shown by its
`client_id` instead. A CIMD
client's own `client_name` appears on a second line, "name not verified", after
control, bidi and zero-width characters are stripped and the length is capped at 64.
It is hidden when it could pass for Claude, ChatGPT, Codex, OpenAI, Anthropic, Gemini or Meta Muse,
unless the redirect URI is that vendor's and the document is served from exactly that
vendor's host (a subdomain does not count). Accents,
spacing, punctuation, digit-for-letter swaps (`Cl4ude`) and common look-alikes (`I` for `l`, `rn` for `m`) are ignored, and a name that mixes
Latin with Cyrillic or Greek letters, or has a Latin letter with no ASCII form (such as `ɑ` or `ø`), is hidden. So a CIMD client that redirects to loopback
and is named after one of them shows no name. A DCR client has no name on the screen,
because `/register` does not keep one. The long `client_id` is cut to its first 48
characters, with invisible characters dropped; the redirect URI is always shown in full. A
custom `render` receives the same cleaned values as `input.clientHost` and `input.clientName`
(both optional) and never the raw name. They are cleaned, not escaped: HTML-escape them in your markup.

The built-in interstitial ships `Content-Security-Policy`,
`X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and HTML-escapes
every reflected value (`client_id` and `redirect_uri` are attacker-
controlled input up to this point). If you supply `render`, you own that
hardening for your own markup.

Approval tickets are sealed (AES-GCM, single-use via the same store as
auth-code replay protection, 5-minute TTL) and re-checked against the
resolved user at redemption — approving as one user and redeeming as
another is rejected, and a ticket can never be presented at `/token` as an
authorization code, or vice versa.

## Tool registry

Schema and handler live in one place — no parallel "defs" and "handlers" lists to keep in sync:

```ts
createToolRegistry(tools) // validateArgs defaults to true; pass { validateArgs: false } to skip it
// onToolError?: (exc) => string — default redacts to "Tool execution failed"
```

- Handler may return a `string` or `{ content, isError? }`
- A thrown handler exception becomes `isError: true` (not a transport error)
- `registry.call(name, ...)` itself returns `isError: true` for an unknown
  `name` too — but the JSON-RPC `tools/call` dispatch (`createMcpHandler` /
  `createMcpApp`) checks the name against the registry *before* calling it,
  and answers an unrecognized one with a protocol-level `-32602` error
  instead: MCP distinguishes "this request doesn't refer to a real tool"
  from a tool's own execution outcome. The registry's `isError: true`
  fallback only surfaces to a caller that invokes `registry.call` directly,
  outside that dispatch.
- Thrown exceptions are **redacted** by default (`"Tool execution failed"`); pass `onToolError` to map them. An `onToolError` that itself throws or returns a non-string falls back to the redacted default
- Duplicate tool names throw at registry construction
- `validateArgs` is on by default (`createToolRegistry` and `createMcpApp`). Arguments are checked against `inputSchema` with a built-in JSON Schema 2020-12 evaluator. A keyword it cannot honour (`unevaluatedProperties`, `$dynamicRef`, a non-local `$ref`, a `pattern` with a backreference or lookahead, ...) throws at construction, so a schema never looks enforced when it is not. `$schema` may be 2020-12, 2019-09 or draft-07. `format` and `x-*` are annotations. To use a schema the evaluator rejects, pass `schemaValidator` (your own check; the construction-time checks are then yours). Keywords, bounds and the `pattern` caveat: [reference.md](reference.md#json-schema-2020-12)
- `outputSchema` describes a result's `structuredContent`, and `validateOutput` (default: follows `validateArgs`) rejects a result that breaks it with "Tool returned an invalid result". `annotations` are hints for clients and never authorize anything. `x-mcp-header` mirrors an argument into a `Mcp-Param-*` header for 2026-07-28 clients. All three: [reference.md](reference.md#tool-results-and-annotations)

A property annotated `x-mcp-header` is sent by a 2026-07-28 client as a request header too, and the server answers `-32020` over HTTP 400 when the header and the argument differ:

```ts
import { defineTool } from "mcp-trellis";

export const regionReport = defineTool({
  name: "region_report",
  description: "Sales report for one region",
  inputSchema: {
    type: "object",
    properties: { region: { type: "string", "x-mcp-header": "Region" } }, // client sends Mcp-Param-Region
    required: ["region"],
  },
  scope: "mcp",
  handler: async (_ctx, args) => `Report for ${String(args.region)}`,
});
```

### Hiding tools, and other opt-ins

- `hideToolsOutsideScope: true` lists only tools the caller's scopes allow. `"strict"` also answers a `tools/call` for a hidden tool as an unknown tool (`-32602`) instead of `403`.
- `uiResources` attaches an HTML view to a tool: [mcp-apps.md](mcp-apps.md). `resources` serves read-only data: [resources.md](resources.md). `skills` (experimental) serves Agent Skills: [skills.md](skills.md).
- `cimd: true` turns on Client ID Metadata Documents; `cimdCache`, `cimdFetch`, `cimdAllowedPorts` and `cimdRequireJsonContentType` tune it: see [reference.md](reference.md#createmcpapp-options).

### Wrapping an API as a tool

`ToolDef` stays the primitive. `defineTool` and `apiTool` are optional sugar for
the common case — turning "I have an API" into "I have an MCP tool" without
hand-rolling arg validation or fetch/error plumbing each time:

```ts
import { apiTool } from "mcp-trellis";

const getWeather = apiTool({
  name: "get_weather",
  description: "Current weather for a city",
  inputSchema: {
    type: "object",
    properties: { city: { type: "string" } },
    required: ["city"],
  },
  // any Standard Schema v1 validator (https://standardschema.dev)
  input: citySchema,
  request: (_ctx, { city }) =>
    `https://api.example.com/weather?city=${encodeURIComponent(city)}`,
  respond: async (res) => {
    const data = await res.json();
    return `${data.tempC}°C, ${data.condition}`;
  },
});
```

- **`inputSchema` stays required** — it's what `tools/list` actually advertises to
  clients, and there's no library-agnostic way to derive JSON Schema from an
  arbitrary Standard Schema validator. Keep the two in sync.
- **`input`** (optional) parses and types `args` before your handler runs — any
  [Standard Schema](https://standardschema.dev)-compliant validator works,
  nothing library-specific. A validation failure returns `isError: true` with
  the issues and never calls your handler.
- **`apiTool`** builds on `defineTool`: give it `request` (build the outgoing
  call from typed args) and optionally `respond` (shape a 2xx response;
  default is the body as text). Non-2xx becomes `isError: true` automatically
  — **status only by default, the upstream body is never forwarded** (it
  could contain internal detail, tokens, or SQL an upstream error page
  echoes back). Pass `onError(res)` to shape it yourself, e.g. include a
  redacted version of the body. Redirects are **not followed** by default
  (`redirect: "manual"`; `"error"` and `"follow"` are available): `fetch`
  forwards custom headers such as `X-Api-Key`, and a POST body on a 307/308,
  to whatever `Location` the upstream names, and would let an open redirect
  reach internal addresses. `fetch` is overridable — testing, request
  signing, a custom agent.
- **`timeoutMs`** (default `30000`) aborts the upstream call past that many
  ms — an upstream that never responds otherwise hangs the tool call (and
  the MCP request behind it) indefinitely. Pass `false` to disable; a
  timeout firing surfaces as `isError: true` with a clear message, not a
  thrown exception `onToolError` would redact.
- **`maxResponseBytes`** (default 1 MiB) caps the upstream response body
  before `respond`/`onError` ever see it — the same memory-exhaustion shape
  an unbounded *incoming* request body is. Exceeding it also surfaces as
  `isError: true`, not a thrown exception.
- `defineTool` alone (without `request`/`respond`) is just the typed-args
  layer over a regular `ToolDef` — use it for anything, not only REST calls.

## Multi-tenant (SaaS connectors)

OAuth establishes who is calling, not which tenant or record they may access.
Never trust a `tenantId` or record id that arrives as a tool argument: derive
the tenant from trusted application state and check permissions on every
operation in your data layer. A user who belongs to tenants A and B can ask a
tool for tenant B's invoice; only your query can say whether that user may see
it.

Resource-per-tenant already works with **zero library change**.
`canonicalResource(origin, resourcePath)` is derived per request, and the
audience check in `createMcpApp` rejects a token minted for another origin
before any tool runs. Deploy `acme.mcp.example.com` and
`globex.mcp.example.com` as separate Hosts and cross-tenant token reuse is a
protocol failure, not an application bug.

For the in-tool half, derive the tenant from the request Host (or from the
verified audience after the library check) in your `context` port — that
selects the tenant. It does not authorize the user: audience binding proves the
token fits this server, not that the person belongs to the tenant. Check
membership when you mint the token and again on each tool call, as
[`examples/multi-tenant.ts`](../examples/multi-tenant.ts) does. Optional `claims` from `verifyToken` (plan, role, …) are
handy metadata on `principal`; they are **not** Host→tenant authorization.
A forged `claims.tenant_id` with a matching audience must not change which
tenant's data a tool can see.

**Host caveat (API requirement).** On Node, multi-tenant needs a Host-derived
origin (`trustProxy: true` without a fixed `origin`). That path **requires**
a non-empty `allowedOrigins` at `asNodeHandler` construction — omit it and
construction throws. Use exact origins and/or `*.example.com` wildcards for
**https** subdomains; the **resolved** origin must match or the request
returns **400** before any OAuth or MCP handling. Loud opt-out:
`allowedOrigins: ["*"]` (admits any Host — only behind a proxy you trust to
strip client `X-Forwarded-*`). A fixed `origin` absent from a non-empty list
fails at construction; with a fixed `origin` the allowlist is optional
defense-in-depth. Absolute-form request targets are rebased onto that
validated origin, so a spoofed URL line cannot override it. A fixed `origin`
is otherwise safe but collapses every tenant onto one resource, so it cannot
do subdomain-per-tenant.

On Cloudflare Workers (or any wildcard route), apply the equivalent
allowlist check on `new URL(req.url).origin` before calling `app.fetch`
(`isAllowedOrigin` from `mcp-trellis/node`, or the same module the Worker
example imports).

Typechecked example with a membership check at token mint and on every tool
call, covered by `test/e2e/multi-tenant.test.ts`:
[`examples/multi-tenant.ts`](../examples/multi-tenant.ts)
(needs a Host matching `*.mcp.example.com` — loopback alone is rejected). Its
`resolveUser` reads a demo header; replace it with your real session.
Shared `codeStore` / revocation shapes: [`examples/stores.ts`](../examples/stores.ts)
(atomic `setIfAbsent` for auth codes; Workers KV alone is not enough).
`audit` metrics sink (ring + DB sketch): [`examples/audit-store.ts`](../examples/audit-store.ts).
Worker mount: [`examples/cloudflare-worker.ts`](../examples/cloudflare-worker.ts)
(typecheck-only in CI — no wrangler).
