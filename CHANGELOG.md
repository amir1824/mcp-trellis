# Changelog

All notable changes to this project are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [3.6.0] - 2026-12-22

### Added

- **`muse` client profile (additive).** `clients: ["muse"]` lets Meta Muse's custom connectors register: a public client with PKCE and three exact callbacks, one on `agent.meta.ai` and two on `muse.ai`. The callbacks come from connectors reported to work with Muse, not from a list Meta publishes, and the profile has not been verified against a live Muse account yet. If Muse asks for another callback, the `register_rejected` or `register_redirects_dropped` audit entry names it and `extraRedirectUris` allows it. The built-in consent page hides a CIMD client name that claims to be Meta Muse.
- **`/authorize` refusals reach `audit` (additive).** An error sent back to the client's callback (response type, PKCE, `resource`, scope) is the new OAuth event `authorize_rejected`, with the `client_id` and the error in `reason`. Responses are unchanged. It can be caused without logging in: rate-limit `/authorize` at the edge if your sink stores entries.
- **Dropped callbacks reach `audit` (additive).** A `/register` accepted without some of its redirect URIs is the new OAuth event `register_redirects_dropped`, naming them like `register_rejected` does. The response is unchanged.
- `withoutOfflineAccess` in `mcp-trellis/advanced`, for a host that composes its own authorize flow.
- **MCP 2025-11-25 is served (additive).** `initialize` answers it when a client asks for it, the `MCP-Protocol-Version` header accepts it, and `server/discover` lists it. Answers are shaped as for 2025-06-18; arguments that fail the tool's `inputSchema` were already an `isError` result, as the revision describes. Its optional additions (icons, tasks, URL elicitation, sampling with tools, SSE polling) are not implemented. `DEFAULT_PROTOCOL_VERSION` is unchanged (2025-06-18). `PROTOCOL_VERSIONS` has one more entry, so code that lists it, or relied on this header answering 400, sees a difference.
- **Refusals that were silent now reach `audit` (additive).** A refused `MCP-Protocol-Version` header is an MCP entry with `error: "unsupported_protocol_version"` and the new `protocolVersion` field, which `consoleAudit` prints as `protocol=`. A `/register` POST refused for its body is the OAuth event `register_rejected` (a body the Node adapter itself refuses as too large is not). Its `reason` lists up to 10 requested redirect URIs without userinfo, query or fragment, each cut at 200 characters, and the whole `reason` at 512. A URI with `?`, `#`, `@` or non-ASCII text is listed as the URL parser writes it, which can differ from what was sent: a lookalike letter in an `https` host shows as punycode, but fullwidth letters, a default port or an empty query are normalized away, so a refused URI can read like an allowed one. A URI that cannot be shown safely is listed as `[unreadable URI]`. Responses are unchanged. Both can be caused without authentication: rate-limit `/register` and `/mcp` at the edge if your sink stores entries. A host that switches exhaustively on `error` or `event` should handle the new values.
- **`MintAccessTokenInput.redirectUri` (additive).** `/token` passes `mintAccessToken` the redirect URI the auth code was bound to, after matching it against the token request. A host can tell callbacks apart (Claude, ChatGPT) without reading the token request itself. It is a label, not proof of identity: loopback and CIMD clients choose their own. It is not part of `RefreshAccessTokenInput`: a host that needs it on refresh stores it with the refresh token. The field is optional in the type, so code that builds a `MintAccessTokenInput` itself still compiles.

### Changed

- **`offline_access` no longer fails a connection.** When it is not advertised and stands beside another scope, it is left out of the grant at `/authorize` and on refresh; before, the request was refused with `invalid_scope`. The token response names the scope that was granted. Alone it is still refused, and a server that advertises it is unchanged.
- **A refused scope is cut at 200 characters in `error_description`,** so a very long one cannot overflow the `Location` header.
- **A redirect URI holding hidden characters is refused** (whitespace other than a plain space, such as a line break or a tab, or Unicode's `Other` category: control, zero-width and bidi characters among them) at `/register` and `/authorize`, including one already sealed into a `client_id` or listed by `clientStore` or a client metadata document. The URL parser drops some of them, so such a URI passed the loopback allowlist and reached `mintAccessToken` with its line breaks. `isAllowedRedirectUri` returns `false` for them. A plain space is accepted as before, and so are some characters that draw nothing, such as U+3164.

### Fixed

- `/register` no longer answers 500 when a `redirect_uris` entry is an object that cannot be turned into text. Entries that are not strings are now ignored: the answer is 400 when no allowed URI is left, and a nested array holding an allowed URI no longer registers it.

## [3.5.0] - 2026-11-25

### Added

- **MCP 2026-07-28 (additive; a minor release).** A POST that carries `MCP-Protocol-Version: 2026-07-28` is served by a separate path: `server/discover`; required `_meta` (`protocolVersion`, `clientCapabilities`); `Mcp-Method` and `Mcp-Name` checked against the body before any method runs (`-32020`, HTTP 400); `-32022` when a request's header and `_meta` both name a version this server lacks; `resultType: "complete"` on success results; `ttlMs: 0` and `cacheScope` on `server/discover`, `tools/list`, `resources/list` and `resources/read` (`private` for anything served after authentication or a scope check, `public` only for an anonymous `server/discover`); `initialize` and `ping` answer 404 with `-32601`; an oversized body answers `-32600` over HTTP 413 instead of `-32002`. Requests without that header are answered exactly as before for 2024-11-05, 2025-03-26 and 2025-06-18, with one narrow exception: a request whose header and `_meta` protocol version both name the same unknown version gets `-32022` instead of `-32600` (not for `initialize`); `PROTOCOL_VERSIONS` and `DEFAULT_PROTOCOL_VERSION` are unchanged. A server with `uiResources` also lists `extensions["io.modelcontextprotocol/ui"]: {}` in the `initialize` capabilities of every version. See `docs/reference.md#2026-07-28-requests`.
- A host that set `publicMethods` keeps full control: a 2026-07-28 request is anonymous only for `server/discover` by default, or for the methods it lists (never `initialize` or `ping`).

- **CIMD hardening options (additive, all off by default; a minor release).** `cimdFetch` (the fetch CIMD documents are retrieved with, so a Node host can pin the connection and close DNS rebinding), `cimdAllowedPorts` (ports a CIMD URL may use; `[443]` recommended) and `cimdRequireJsonContentType` (refuse a document not served as JSON).
- **`hideToolsOutsideScope: "strict"`.** Hides tools the caller may not use and answers a `tools/call` for one as an unknown tool (`-32602`), not `403`. `true` and `false` are unchanged.
- A security regression suite in `test/security/` covering cross-user and cross-tenant access, unauthorized discovery, direct access, revocation within token semantics, client and resource binding, cache isolation, malformed requests and calls that come from an MCP App; the threat model in `docs/security.md` gains the tenant-isolation boundary, a table of caches and shared state, and a restrictive profile.

- **General resources (additive, opt-in; a minor release).** `resources` on `createMcpHandler` and `createMcpApp`: read-only text resources with a fixed `uri`, an optional `scope` (tool semantics) and `allow(principal)`, and `read(ctx)`. They are listed by `resources/list` and returned by `resources/read` only to principals allowed to see them, share one authorization path with MCP Apps documents, build `context` only for an authorized read, and are audited like tools. Under `hideToolsOutsideScope: true` or `"strict"` a refused read answers as an unknown URI. Not included: templates, subscriptions, completion, pagination and binary bodies. A UI-only integration is answered byte for byte as before. See `docs/resources.md`.
- The audit `error` field can be `resource_failed` (a resource's `read` threw or returned an invalid shape; its text is never recorded), `rule_denied` (a resource's or skill's `allow` returned anything but `true`) or `rule_failed` (it threw). The caller sees the same unknown-resource answer for both rule outcomes. A host that switches exhaustively on the value should handle them.
- `docs/mcp-apps.md` gains a comparison with the MCP Apps specification (2026-01-26) and an interoperability table; no MCP Apps host was run, so every host is listed as not tested.

- **Experimental Skills over MCP (additive, opt-in; a minor release).** `skills` on `createMcpHandler` and `createMcpApp` (`@experimental`): text skills with their own `scope` and `allow`, served by `skills/list`, `skills/get` and `resources/read` at `skill://<name>/...`, with the extension `io.modelcontextprotocol/skills` declared. Pinned to `ext-skills` commit `c0705f9`; manifest with `sha256` digests and byte sizes; 512 files and 16 MiB per skill; a hidden skill answers as unknown under `hideToolsOutsideScope`. No host was tested; nested skills, dynamic content and `resources/directory/read` are not included. Without the option every response is as before. See `docs/skills.md`.

- **Tool results and annotations.** `ToolResult.structuredContent` may be any JSON value for a 2026-07-28 client. Clients on 2024-11-05, 2025-03-26 and 2025-06-18 never receive a non-object `structuredContent` or an `outputSchema` whose root type is not `"object"`, so put the answer in `content` as text too. `ToolDef.outputSchema` is listed in `tools/list`. With `validateOutput` (default: follows `validateArgs`) a result that breaks it becomes the error "Tool returned an invalid result" with no data echoed, and `onOutputViolation(tool, violations)` receives the reason for your server log. `ToolDef.annotations` (`title`, `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) are listed in `tools/list`; they are hints, never used for authorization, and an unknown or wrong-typed field throws at construction. See `docs/reference.md#tool-results-and-annotations`.
- **JSON Schema 2020-12 evaluator and `schemaValidator`.** Tool schemas support the keywords in `docs/reference.md#json-schema-2020-12`, among them `pattern`, `patternProperties`, `prefixItems`, `contains`, `dependentRequired`, `dependentSchemas`, `if`/`then`/`else`, `oneOf`, `multipleOf`, `uniqueItems` and local `$ref`, `$defs` and `$anchor`. `$schema` may be 2020-12, 2019-09 or draft-07 (all evaluated as 2020-12). `format` and `x-*` keys are annotations. Depth, subschema count, work per validation and `pattern` input (4096 code units) are bounded, and going over a bound rejects the call. `pattern` and `patternProperties` run on a built-in non-backtracking matcher (linear time, charged to the work budget), so no pattern can hang a call; a backreference, lookaround, `\p{...}`, an inline flag or invalid syntax throws at construction. `schemaValidator` on `createMcpApp` and `createToolRegistry` replaces the evaluator for arguments and results; one that throws or returns a non-array fails closed. `SchemaValidator` is exported from `mcp-trellis/advanced`.
- **`x-mcp-header`.** An `inputSchema` property annotated with `x-mcp-header` is mirrored by a 2026-07-28 client in a `Mcp-Param-*` header. A missing, different, over-long or invalid header answers `-32020` over HTTP 400 before the handler runs, with a fixed message that names the header and never a value (audit `error`: `param_header_mismatch`). The annotation is checked at construction, and the browser preflight lists the header names (visible to anonymous callers). Integers must be canonical (`42` or `42.0`), and a base64 value keeps a leading BOM. The Node adapter rejects a repeated header. Older versions skip the check. See `docs/reference.md#x-mcp-header`.
- **Client extensions (2026-07-28).** A request declares its extensions in `_meta`. Without `io.modelcontextprotocol/ui` (with `mimeTypes` that include `text/html;profile=mcp-app`) the server omits `_meta.ui` from `tools/list`, leaves `ui://` documents out of `resources/list` and answers their `resources/read` as unknown. Older versions are unchanged. A server with `uiResources` declares `io.modelcontextprotocol/ui` in `initialize` and `server/discover`.
- **MCP Apps fields.** `UiResource` takes `blob` (base64 of the HTML, at most 16 MiB decoded) instead of `html`, `csp.frameDomains`, `csp.baseUriDomains`, `permissions` (`camera`, `microphone`, `geolocation`, `clipboardWrite`, each `{}`), `domain` and `prefersBorder`. See `docs/mcp-apps.md`.

### Changed

- The browser preflight answer (`optionsResponse()`, used on the MCP endpoint and the OAuth endpoints) also allows the `Mcp-Method` and `Mcp-Name` request headers. `corsHeaders()` on ordinary responses is unchanged.
- A `uiResources` URI is now checked at construction like a general resource URI: RFC 3986 ASCII characters, a lowercase scheme, at most 512 characters. A `ui://` URI with a space, a non-ASCII character or more than 512 characters now throws when the handler is created.

### Fixed

- A tool error result whose first text block is not a string no longer ends the request in a 500; it is returned as the tool's result.
- A failed skill manifest hash is retried on the next call instead of being kept.

### Migration

Things that can break existing code:

- **Types.** `JsonSchema` subschema fields (`properties`, `items`, `allOf`, ...) now include `boolean`, so code that reads `schema.properties.x.type` needs a narrowing step. `ToolResult.structuredContent` is `unknown`. `UiResource` is a union of an `html` and a `blob` variant, so spreading or assigning a `Partial<UiResource>` needs a narrower type.
- **`$schema` is checked.** It was ignored before. A value other than 2020-12, 2019-09 or draft-07 now throws at construction while `validateArgs` is on, as do `definitions`, `dependencies`, array-form `items`, `additionalItems`, `$recursiveRef`, `$recursiveAnchor`, a non-local `$ref` and the other unsupported keywords. Fix the schema, pass a `schemaValidator`, or set `validateArgs: false`.
- **`pattern`.** It no longer throws, but a string over 4096 code units (`MAX_PATTERN_INPUT_LENGTH`) is rejected, and a pattern using a backreference, lookaround, `\p{...}`, an inline flag or invalid syntax throws at construction. Simplify it or use a `schemaValidator`.
- **`structuredContent`.** A non-object value was a tool failure; on a 2026-07-28 request it now passes. Older versions still never receive it.
- **`outputSchema`.** A tool that sets one is checked on every successful result. Set `validateOutput: false` to skip it.
- **Extensions.** A 2026-07-28 client that did not declare `io.modelcontextprotocol/ui` no longer sees `_meta.ui` or `ui://` documents. Older clients are unchanged.
- **`uiResources` URIs** are checked at construction (see Changed).

Rollback: every new option defaults to the old behaviour, so a host that never sets them is unaffected, except for the points above. Reverting this release restores the previous answers for hosts that did. For resources, remove the `resources` option. For skills, remove the `skills` option. For a schema rejected at construction, set `validateArgs: false`.

## [3.4.0] - 2026-11-24

### Added

- **MCP Apps (additive, optional).** `ToolDef.ui` (`{ resourceUri: "ui://...", visibility? }`) is listed as `_meta.ui` in
  `tools/list`; `uiResources` on `createMcpApp` and `createMcpHandler` registers the HTML a tool points at. A server
  with a UI declares `resources` in `initialize` and answers `resources/list` and `resources/read`
  (`text/html;profile=mcp-app`); a server without one is byte-identical to before. A resource is readable by
  a principal who may call at least one tool that references it; both methods need authentication and are
  audited (`AuditEntry.resource`). CSP origins are checked at construction (exact `https://` origins,
  `https://*.host`, `wss://` for `connectDomains`). Bad UI configuration throws at construction.
  `ToolResult` gains `structuredContent` and `_meta`, and `content` now accepts the standard blocks
  (text, image, audio, resource_link, resource); a non-object `structuredContent` or `_meta` is a tool
  failure. Type-level note: because `content` is now a union, `content[0].text` reads as `string | undefined`
  for code that inspects a `ToolResult` (for example from `registry.call`); narrow on `type === "text"`.
  See `docs/mcp-apps.md` for host limits.

## [3.3.0] - 2026-11-11

### Changed

- The built-in consent screen leads with a host the server controls (the CIMD document's
  host, else the redirect host; "An app on this device" for loopback) instead of the raw
  `client_id` (a client resolved from `clientStore` still shows its `client_id`). The `client_id` is cut to 48 characters, scopes are a list, and long values
  wrap. HTML that depended on the old text ("<client_id> is requesting access to your
  account") will not match. A custom `consent.render` is unaffected.
- Docs. The README client table records the maintainer's manual
  check of Claude and the ChatGPT connector (Gemini Enterprise stays pending). `clients` is
  described as compatibility presets, not an allowlist, with `allowLoopback: false` as the
  way to narrow it (not for CIMD clients). The docs now say what ends an access token, add a production auth
  profile, state the `/register` partial-acceptance contract, and list the known limits
  (no rate limiting, no external audit) in the README and `SECURITY.md`. The
  `SECURITY.md` supported-versions table now names `3.x`.

### Added

- **Consent screen identity.** `ConsentRequest` gains optional `clientHost` and `clientName`.
  `clientName` is a CIMD client's own name, cleaned (control, bidi and zero-width characters
  stripped, stacked marks limited, 64 characters) and shown under "name not verified". It is
  hidden when it could pass for Claude, ChatGPT, Codex, OpenAI, Anthropic or Gemini (accents,
  spacing, punctuation, digit-for-letter swaps, `I`/`l` and `rn`/`m` look-alikes, Latin mixed with Cyrillic or Greek, and Latin
  letters with no ASCII form are caught) unless the redirect URI is that vendor's and the
  document is served from exactly that vendor's host.
  Both fields are cleaned, not escaped: a custom `render` must HTML-escape them. `consent.appName` and `consent.scopeDescriptions` set what the built-in
  screen says the app reaches and what each scope means. Additive: an existing `render`
  keeps working. A DCR client still has no name, because `/register` does not keep one.
- Tests that pin `clients` as presets: loopback registration works by default and is
  refused with `allowLoopback: false`.

### Security

- **CIMD DNS can no longer starve the thread pool.** The default resolver uses
  `resolve4`/`resolve6` (c-ares) instead of `dns.lookup`, so a flood of unauthenticated
  `/authorize` requests for slow-resolving hosts cannot stall HMAC and AES verification on
  `/mcp` and `/token`. Each lookup gets 5 s and at most 8 run at once; the rest fail with
  `dns_failed`. The resolver follows `/etc/resolv.conf`, so the hosts file, search domains and macOS
  system or VPN resolver settings are no longer consulted (pass `cimdLookup` to keep your own
  resolver; check this before upgrading a macOS or split-DNS deployment). Only matters with `cimd: true`.
- A `codeStore.consume` answer other than exactly `true` now counts as "already used" for auth
  codes and consent tickets, as it already did for refresh tokens. A JavaScript store that returns
  a truthy non-boolean can no longer let a replay through.
- A CIMD `client_id` over 2048 characters is not treated as a CIMD id, a throwing
  `cimdCache.get` is a cache miss, and a `max-age=0` document is not cached.
- The SSRF guard refuses zero-padded and out-of-range IPv4 forms (`010.0.0.1`, `300.1.1.1`)
  and the full-form SIIT address `::ffff:0:a.b.c.d`.
- The consent page sends `X-Content-Type-Options: nosniff` and `base-uri 'none'`, and no
  longer throws for an unparseable redirect URI.
- Audit sink fields (`clientId`, `reason`) have control characters and line breaks removed.

## [3.2.0] - 2026-11-07

### Added

- **`AccessDeniedError`** (exported from `mcp-trellis` and `mcp-trellis/oauth`). Throw it
  from `mintAccessToken` or `refreshAccessToken` to refuse a grant on purpose. The token
  endpoint now answers `400 invalid_grant` with a generic "access denied" instead of
  `500 server_error`, and the message goes to `audit` only, so it can name a tenant or user
  without telling the caller. Any other thrown error is still a `500`. Additive: no existing
  behavior changes.

### Changed

- The README quickstart sets `clients: ["claude", "codex"]` (the default is `["claude"]`), says
  that OAuth decides who is calling and not which tenant or record they may reach, and lists
  the two environment variables `npm run demo` needs. The demo's error message now prints them.
- `docs/ROADMAP.md` and `docs/compatibility.md` were removed; the README holds the protocol
  status and the client table.

### Fixed

- `examples/multi-tenant.ts` now checks tenant membership when it mints a token
  and on every tool call. Before, it only mapped the Host to a tenant, so any
  signed-in user could get a token for any tenant. Covered by
  `test/e2e/multi-tenant.test.ts`. A refusal there now uses `AccessDeniedError`.

## [3.1.0] - 2026-11-07

### Added

- **`signedTokenAuth({ isUserActive })`** is checked on every verified token and every
  refresh; only `true` passes and a throw is a 500. Before, a token stayed valid after
  the user was removed, disabled or logged out, until it expired.
- **`signedTokenAuth({ refreshTtlSeconds })`** (opt-in) adds single-use rotating refresh
  tokens, so a connector renews without sending the user back to the browser every
  `ttlSeconds`. Bound to user, client, resource and scope, with an absolute lifetime
  fixed when the authorization code is redeemed. Needs `codeStore` and `isUserActive`.
  `/revoke` is mounted and burns refresh tokens.
- **`signedTokenAuth({ secret: [new, old] })`**: the first secret signs, every entry
  verifies and seals, so replacing a secret no longer invalidates every outstanding
  token and DCR `client_id` at once.
- **A readable page for a failed consent POST** when `Accept` lists `text/html`:
  expired ticket, ended session or a second Approve. Same `400`; other callers keep the
  JSON.
- `docs/security.md` gains *Sessions and expiry*.

### Changed

- **A rejected bearer token now carries `error="invalid_token"`** in `WWW-Authenticate`
  (RFC 6750 §3.1), one code for every reason, for every host (a custom `verifyToken` or
  `authenticate` included). An `error` the host set in its own `wwwAuthenticate` is kept.
  No bearer: the header is unchanged.
- **The DCR response lists `refresh_token` in `grant_types` whenever the AS advertises
  it**, for every host: one that supplies its own `refreshAccessToken` port now sees it
  too, where before the response always said `authorization_code` only.
- `signedTokenAuth` validates each `secret` entry (at most 8) when it is called, not
  at the first request, and passes the list on as `codeSecret`.

### Fixed

- **A double-clicked Allow on the built-in consent page no longer strands the user.** The
  second POST found the ticket spent and the browser showed its error instead of the
  redirect with the code. The page now submits once, through an inline script its CSP
  allows by hash (`script-src 'sha256-…'`); a host `consent.render` is unchanged.
- **A failing `cimdCache` write no longer fails resolution.** In 3.0.0 a
  rejected `cache.set` threw out of `resolveCimdClient` (documented as `null`
  on any failure) and turned a valid, already-checked document into a server
  error at `/authorize` and `/token`. The write is now best-effort and not
  audited: a cache that stays down only shows up as every call re-fetching.
- **CIMD reason codes name the real cause.** A hop timeout during the body
  read is `timeout` (was `fetch_failed: Error`); a host-supplied `cimdLookup`
  that throws or returns no addresses is `dns_failed` (was `fetch_failed` /
  `blocked_address`); the Workers `resolve4`/`resolve6` fallback keeps the
  resolver's error code; an IP-literal `client_id` host skips DNS instead of
  failing it. `apiTool` detects a body-read timeout by error class
  (`BodyReadAbortedError`) instead of by message.
- **`clients: ["codex"]` also accepts ChatGPT's per-connector redirect**,
  `https://chatgpt.com/connector/oauth/{id}` (one `[A-Za-z0-9_-]{1,128}` id
  segment, exact string match). Routers built directly opt in with
  `redirect.allowChatgptConnector`.

### Documentation

- `docs/security.md` adds `/authorize` to the edge rate-limit guidance: with
  `cimd: true`, each unresolvable `client_id` there costs an outbound fetch and
  one `cimd_resolve_failed` audit entry.
- **README rewritten for first-time visitors**: the one-line pitch, the example
  before the install, a numbered quick start, what you bring (your session and a
  shared code store), CIMD as an opt-in capability, the implemented MCP protocol
  versions, and one neutral comparison against Better Auth, Cloudflare
  `workers-oauth-provider`, Scalekit, WorkOS and the official SDK v2.
- An animated architecture flow and a draw.io architecture diagram (with its
  editable source) in `docs/media/`, not shipped in the npm package.
- Removed an unreferenced architecture HTML page and a mock demo still from
  `docs/diagrams/`.
- `docs/ROADMAP.md` is condensed to what the library is, what is next and the
  non-goals; the shipped history stays in this file. A stale "known gaps" entry
  (`pruneMemory`, no longer in the code) is gone.
- The deprecated aliases in `src/deprecated.ts` and `src/oauth/deprecated.ts` said
  "Removed in 3.0" while still exported; they now say they go in the next major
  release. `docs/security.md` no longer refers to the unpublished 1.2.0.
- `docs/compatibility.md` records the 3.1.0 package smoke test and the
  maintainer-reported production use with Claude, and says what that does not
  cover.

## [3.0.0] - 2026-10-28

Security hardening plus ChatGPT connector fixes. **Two defaults change** (hence
the major): `apiTool` no longer follows redirects, and `asNodeHandler` with a
loopback `origin` answers 400 to a foreign `Host` — see *Security* below for the
one-line opt-outs. No live ChatGPT session has been recorded yet; see
`docs/compatibility.md`.

### Added

- **CIMD failures are diagnosable.** A CIMD `client_id` that does not resolve is
  now audited as `cimd_resolve_failed` at `/authorize` too (previously only at
  `/token` and `/revoke`, with one constant reason), with a reason code:
  `dns_unavailable`, `dns_failed`, `blocked_address`, `blocked_url`,
  `http_status`, `redirect_refused`, `too_large`, `timeout`, `not_json`,
  `document_invalid`, `client_id_mismatch`, `auth_method_unsupported`,
  `redirect_uris_invalid`, `fetch_failed` — e.g. `http_status: status 403
  (authorize)`. Details are static text, an HTTP status or a DNS error code,
  never an address, header, body or redirect target; the connector still gets
  the same generic `unauthorized_client`.
- **`clients: ["codex"]` allows ChatGPT's stable connector redirect**
  (`https://chatgpt.com/connector_platform_oauth_redirect`) for dynamic client
  registration. It was empty, so `/register` answered `invalid_redirect_uri`
  for ChatGPT unless the host listed the URI by hand.
- **Default CIMD DNS lookup falls back to `resolve4` / `resolve6`** when
  `dns.lookup` is "Not implemented" (some Workers runtimes). A missing host is
  now reported as `dns_failed (ENOTFOUND)` instead of "lookup unavailable".

### Security

- **Prototype-key lookups.** `/token` (`grant_type`), JSON-RPC `method` and the
  HTTP verb were looked up on plain objects, so `constructor` / `toString`
  resolved to `Object.prototype` members and `fetch` returned a non-`Response`
  (and `__proto__` & co. produced a 500 plus a spurious `server_error` audit
  event). Lookups now go through `ownValue`. `tools/call` with a non-string
  `params.name` (e.g. `{"toString":1}`) no longer throws before authentication.
- **`apiTool` no longer follows redirects by default** (`redirect: "manual"`;
  `"error"` / `"follow"` available). `fetch` forwards custom headers such as
  `X-Api-Key`, and a 307/308 POST body, to the `Location` an upstream names, and
  an open redirect could reach internal addresses with the body returned to
  the model. **Behaviour change:** an upstream 3xx now surfaces as
  `Request failed: 3xx (redirect not followed; set redirect: "follow" to allow
  it)`; pass `redirect: "follow"` only for a fully trusted upstream.
- **`tools/call` with malformed `arguments`** (`"filter=prod"`, an array,
  `null`, a number) is now a `-32602` error instead of running the tool with
  no arguments. An omitted `arguments` still means `{}`.
- **Validation error amplification.** A valid token plus a 1 MB request could
  produce a ~24 MB error message (and audit entry). Validation now stops after
  20 violations (and says so: `stopped after 20 errors; more may follow`), the
  returned message is capped at 2000 characters, and audit copies of tool
  failures / tool names are capped. Truncation never splits a surrogate pair.
- **DNS rebinding against a fixed `origin`.** `asNodeHandler` ignored the
  `Host` header when given `origin`, so a rebinding page could drive the whole
  OAuth flow (including approving the consent screen) from a victim's browser.
  For a loopback `origin` it now answers 400 to any other `Host`
  (`127.0.0.1`, `localhost`, `[::1]` on the origin's port); new
  `allowedHosts` does the same for any origin and widens the loopback default;
  HTTP/2 `:authority` counts as `Host`. `examples/http-server.ts` / the demo
  Docker image take `ALLOWED_HOSTS`. **Behaviour change:** a loopback-origin server reached through a LAN
  address or container hostname needs `allowedHosts`.
- **Origin allowlist collapsed every custom-scheme origin.** `URL.origin` is
  `"null"` for non-special schemes, so `chrome-extension://evil` matched
  `tauri://localhost`; origins are now compared as `scheme//host`, and a
  scheme-less entry such as `localhost:3000` no longer admits them. CORS
  reflects the normalized origin.
- **`allowUnregisteredClients: false` is now enforced at `/authorize`** for a
  sealed DCR `client_id` (issued earlier, or by a sibling instance sharing the
  `codeSecret`), and no CIMD document is fetched for such a router.
- **Consent page CSP.** The `form-action` source is built only from a plain
  `scheme:` / `scheme://host[:port]`; a host carrying `;`, `,` or `'` (CIMD
  `redirect_uris`) can no longer append a directive, and `javascript:`,
  `data:`, `file:`, `blob:`, `about:` and `filesystem:` are never allowed.
  Anything else falls back to `'self'` alone (the redirect back is blocked —
  fail closed).
- **`consoleAudit` log injection.** Caller-chosen values (`client_id`, tool
  name, error text) are truncated to 200 characters; control characters, C1
  controls, Unicode line separators, bidi overrides and zero-width / no-break
  characters are escaped; and a value containing a space, `=` or a quote is
  emitted as a quoted string, so it can neither forge a log line nor a
  `key=value` field. A non-string field no longer throws and loses the line.
  **Output change:** every value with a space is now quoted, MCP `error=` text
  included (`error="Tool execution failed"`, `reason="secretHash mismatch"`) —
  update any alert that greps the old unquoted form.
- **OAuth audit entries** hand a sink at most 512 characters of `clientId` and
  `reason` (`client_id` is read from an unauthenticated request, up to 64 KiB).
- **CIMD SSRF blocklist.** Now also blocks all of link-local `fe80::/10`
  (previously only `fe80:`), site-local `fec0::/10` and Teredo `2001::/32`.
- **Refresh grant:** a whitespace-only `scope` is rejected (`invalid_scope`)
  instead of reaching `refreshAccessToken` as `""`.
- **`readOAuthBody`** parses JSON only for the `application/json` media type;
  `text/plain; x=application/json` is a form body again.
- **Body-size cap on backslash paths.** `/mcp\oauth\token` (which the router
  reads as `/mcp/oauth/token`) now gets the 64 KiB OAuth cap, not 1 MiB.
- **Release workflow.** Split into `verify` (lint, tests, build, pack smoke —
  no OIDC token) and `publish` (`environment: release`, install and build
  only, `--ignore-scripts` on install **and** on `npm publish`, so
  `prepublishOnly` (build + tests) cannot run where the OIDC token is); runs from refs other than `main` / `v*` tags are
  skipped, the workflow is read-only by default, and ref / tag values are no
  longer interpolated into shell scripts. **One-time setup:** create the
  `release` Environment (deployment branches `main` + `v*`, required
  reviewers) — the in-file `if:` guard alone can be edited away on a branch.
- Demo `Dockerfile` runs as the unprivileged `node` user, installs without
  lifecycle scripts, has a `HEALTHCHECK` and a `.dockerignore`.

### Fixed

- **CIMD accepts ChatGPT's client document.** ChatGPT publishes
  `token_endpoint_auth_method: "private_key_jwt"` as a *preference* beside
  `token_endpoint_auth_methods_supported: ["none", "private_key_jwt"]`;
  `/authorize` rejected it with `unauthorized_client: CIMD client_id could not
  be resolved`. A document now qualifies when `none` is among its supported
  methods (plural field wins; the singular field counts only when the plural is
  absent). Still public-only: `private_key_jwt` is not implemented, so a
  document that excludes `none` is rejected.
- Built-in consent page: the CSP `form-action` source for a custom-scheme
  `redirect_uri` (opaque origin `"null"`) is now the scheme (`myapp:`).
- `apiTool`: the default timeout no longer drops the abort signal of a
  `Request` returned from `request`; both signals apply, to the response body
  read as well. A caller abort — whatever its reason — is reported as
  `Request was cancelled`, not as a timeout or `Tool execution failed`, also
  with `timeoutMs: false` (whose message no longer reads `after falsems`). It
  works on Node 20.0–20.2 (no `AbortSignal.any`) without leaving a listener on
  a long-lived signal.
- `tools/call` checks the tool's scope before its `arguments`: a caller
  without the scope gets the 403 step-up challenge, not `-32602`.
- `toWebRequest` drops HTTP/2 pseudo-headers (`:authority`, `:path`), which
  made `new Headers` throw for a Node http2 compat request.
- Consent CSP accepts a redirect host containing `_`.
- A tool handler that returns `undefined`, `null`, a number, or an object
  without `content` is now a tool error (`Tool returned an invalid result`)
  instead of a 500 or a malformed `result`.
- `ConsentOptions.render` docs and `docs/security.md`: a custom consent page
  must use the redirect URI's scheme in `form-action` when its origin is
  opaque (custom-scheme redirects).
- `docs/guide.md`: `validateArgs` defaults to `true` (it said off); the audit
  section no longer says exceptions never appear in entries.
- `examples/multi-tenant.ts`: a tenant named `constructor` is "no rows", not
  an `Object.prototype` member.

### Changed

- `biome.json` schema bumped to match the installed CLI.

## [2.2.0] - 2026-09-16

User-facing story for this cut: simpler auth setup, a demo-first README, Next.js
starter, and Project desk as the Official MCP Registry reference server.
**Verified Claude / ChatGPT connector bullets stay out of the release notes
until live evidence lands in `docs/compatibility.md`.**

### Added

- **`signedTokenAuth`** — one-secret convenience `McpAppAuth`. Derives the
  access-token HMAC key via HKDF (`mcp-trellis:signed-access-token:v1`) from the
  same secret used as `codeSecret`. No refresh/revoke (stateless ceiling).
  Advanced ports remain for JWT/JWKS, opaque stores, and revocation.
- **`examples/nextjs-saas`** — App Router catch-all + cookie session +
  `signedTokenAuth` drop-in starter.
- **Client compatibility** issue template for live vendor-client reports.
- **`examples/project-desk`** — reference remote MCP server for the Official
  MCP Registry (`io.github.amir1824/project-desk`, remotes `streamable-http`)
  and npm companion `mcp-trellis-project-desk`. Points `websiteUrl` at the SDK;
  the `mcp-trellis` package itself is **not** a Registry server.

### Changed

- README opens with an outcome hero, ASCII flow, and a demo-first block
  (install → 30-second example → Project desk). Demo still:
  `docs/diagrams/demo-tool-result.png`.
- `examples/project-desk` is the Project desk implementation; `saas-demo`
  remains the local docs entry (`npm run demo`). Other examples demoted to
  recipes in `examples/README.md`.
- Root `wrangler.toml` deploys Project desk (`mcp-trellis-project-desk`) instead
  of the ping-only Worker sketch.
- Runnable recipes (`http-server`, `express`, Worker) use `MCP_SECRET` via
  `signedTokenAuth` instead of separate code/access secrets.
- npm `description` and keywords (`saas`, `remote-mcp`, `byo-auth`,
  `ai-connector`); GitHub About script updated (topics, Discussions).

### Removed

- `examples/nextjs-route.ts` (replaced by `examples/nextjs-saas`).

## [2.1.0] - 2026-09-15

### Security

- **CIMD SSRF deny-list covers full-form IPv4-mapped addresses** returned by
  DNS / `cimdLookup` (e.g. `0:0:0:0:0:ffff:7f00:1`), not only compressed
  `::ffff:…` forms. Unparseable IPv6 lookup results fail closed. **Ceiling
  unchanged:** TCP connect is still not pinned to the looked-up addresses
  (zero-dep Web `fetch`); classic DNS rebinding between lookup and connect
  remains possible — keep `cimd` off unless you accept that residual risk.

### Fixed

- **The README quickstart no longer answers `initialize` with a 500.** The
  `context` port ran before every JSON-RPC method, including the public
  `initialize` and `ping` where `principal` is `null`, so
  `context: (_r, p) => ({ userId: p!.id })` threw. `context` now runs only for
  a `tools/call` that passed the unknown-tool and scope checks. A new test runs
  the README example as written.
- **`apiTool` reports a timeout that fires while the response body is still
  streaming** as `Request timed out after …ms`, instead of the redacted
  `Tool execution failed`. The fetch `AbortSignal` is threaded into the body
  read; `TimeoutError`, `AbortError`, and mid-body abort are all classified
  as timeouts.
- **`client_secret_basic` parsing follows the RFCs:** the `Basic` scheme is
  case-insensitive (RFC 7235 §2.1), and id and secret are form-decoded, so `+`
  is a space (RFC 6749 §2.3.1).
- **`/register` answers `201 Created`** (RFC 7591 §3.2.1), not `200`.

### Added

- **`mcp-trellis/advanced`** — low-level primitives (PKCE, auth codes, client
  auth, scope/resource parsing, schema validation, HTTP utils) for hosts
  assembling their own flow. Less stable than the other entry points.
- **Boolean `additionalProperties` is validated.** `additionalProperties: false`
  (the default output of `zod-to-json-schema`) used to make `validateArgs`
  throw at construction; it is now enforced. A schema-valued
  `additionalProperties` is still reported as unsupported.

### Deprecated

- The 35 symbols now in `mcp-trellis/advanced` remain importable from
  `mcp-trellis` and `mcp-trellis/oauth` as `@deprecated` aliases, identical to
  the new exports. **Removed in 3.0.** See `docs/reference.md#exports`.
- Calling `consumeAuthCode` without `codeStore`. It falls back to a
  process-local map that cannot enforce single use across instances;
  `codeStore` becomes required in 3.0.

### Changed

- `/token` and `/consent` receive the router-resolved `codeStore` and can no
  longer fall back to a store of their own. The in-memory store (with
  `allowInMemoryCodeStore`) remains process-wide, so apps built per request
  keep single-use.
- `test:coverage` runs on Node 20 (reporting only; thresholds enforced on
  Node 22 in CI). Thresholds raised from 85/75 to 94/88 lines/branches.
- `assertCodeSecret` no longer carries a hardcoded list of example secrets;
  the 32-character floor and the `do-not-reuse` marker already rejected all
  of them.
- `package-lock.json` root version synced (was stuck at `1.0.0`).
- 405 responses from OAuth endpoints carry `{ "error": "Method not allowed" }`
  like every other error body, instead of `{ "detail": "method not allowed" }`.

## [2.0.1] - 2026-09-14

### Security

- **CIMD defaults to off** (`cimd: true` to enable). Default-on fetch of
  attacker-supplied URL `client_id`s was an incomplete SSRF surface.
- **`createMcpApp` wires `cimd` / `cimdCache` / `cimdLookup`.**
- **`/token` and `/revoke` re-resolve CIMD** instead of accepting HTTPS-shaped
  `client_id`s by shape alone under `requireRegisteredClients`.
- CIMD blocks NAT64 (`64:ff9b::/96`); `http:` redirect_uris must be loopback.
- Rejected HKDF derive promises are dropped from the key cache (no poison).

### Changed

- **`auth.allowInMemoryCodeStore` removed.** Use top-level
  `allowInMemoryCodeStore` on `createMcpApp` (same as `createOAuthRouter`).

## [2.0.0] - 2026-09-14

First npm release after `1.0.0`. Tree commits labeled 1.1.x / 1.2.0 were
never published; their changes ship here together with fail-closed defaults.

### Upgrading from 1.0.0

**Breaking**

- **`codeStore` is required** unless you set `allowInMemoryCodeStore: true`
  on `createMcpApp` / `createOAuthRouter`. The silent process-local Map was
  a multi-instance auth-code replay footgun. Single-process demos and tests
  opt in explicitly.
- **`validateArgs` defaults to `true`.** Unsupported JSON Schema keywords
  and object-shaped schemas missing `type: "object"` throw at construction.
  Set `validateArgs: false` only when you intentionally skip schema checks.
- **`insufficient_scope` uses JSON-RPC `-32003`** (`JSONRPC_INSUFFICIENT_SCOPE`),
  not `-32001` (`JSONRPC_UNAUTHORIZED`). HTTP status remains 403.
- GET `/mcp` with a query-string token now returns **401** with
  `WWW-Authenticate` (same shape as POST), not a bare 400 JSON body.

**Also included from unpublished 1.1 / 1.2 tree work**

- `codeSecret` rotation via `string[]`, `hideToolsOutsideScope`,
  `ToolDef.scope: null`, `apiTool` timeout/byte caps, `InvalidOriginError`,
  refresh/revoke `requireRegisteredClients` enforcement, unknown tool →
  `-32602`, Host-derived origin URL validation, case-insensitive `Bearer`,
  register body hardening, shared in-memory jti store, HKDF key cache.

### Added

- CIMD (Client ID Metadata Documents) with SSRF hardening.
- RFC 9207 `iss` on authorize redirects.
- Unified audit sink option (`source: "mcp" | "oauth"`).
- Framework recipes: Next.js route, Express.
- README quickstart 15-line CI acceptance check.

### Security

- RFC 6750 quoted-string escaping in `WWW-Authenticate`.
- Crypto key-cache keys hash the secret; raw secrets no longer sit in Map keys.
- Outer `createMcpApp` catch audits before returning 500.

### Changed

- `publishConfig.provenance: true` restored; releases via Actions OIDC only.
- Supported versions window is `2.x` ([SECURITY.md](SECURITY.md)).

## [1.2.0] - 2026-09-14 (unpublished — folded into 2.0.0)

### Upgrading from 1.1.x

Fully additive for the common path — every existing single-scope,
single-`codeSecret`, default-options server keeps working unchanged. Two
things are worth a deliberate look before upgrading:

- **An unrecognized `tools/call` tool name is now a JSON-RPC `-32602`
  protocol error, not a successful result with `isError: true`.** A host
  that pattern-matched on the old `"Unknown tool: …"` text result needs to
  read the JSON-RPC `error` field instead. Everything else about
  `tools/call` (a tool that exists and runs, and its own thrown/returned
  errors) is unchanged.
- **A multi-scope `createMcpApp`/`createOAuthRouter` now refuses to
  construct if any tool omits `scope`.** This only fires when `scopes` has
  more than one entry — a single-scope server is never affected. Fix it by
  adding `scope: "<one of your scopes>"` to the named tool(s), or
  `scope: null` to state the omission on purpose (any authenticated
  principal, regardless of its scopes, may call it).

### Added

- **`codeSecret` accepts `string[]` for key rotation** (`OAuthPorts.codeSecret`,
  `McpAppAuth.codeSecret`) — the first entry seals new auth codes, consent
  tickets, DCR client assertions, and hashes new client secrets; every entry
  is tried when unsealing/verifying, so material sealed under an older key
  keeps working until you drop it. `ports.audit` sees a new
  `"legacy_code_secret_used"` event whenever a non-primary key was the one
  that actually verified. A single string continues to work exactly as
  before. See [security.md](docs/security.md#rotating-codesecret) for the
  full rotation procedure.
- **`hideToolsOutsideScope`** (`McpHandlerOptions`/`McpAppOptions`, default
  `false`) filters `tools/list` down to tools the calling principal's scopes
  actually satisfy. `tools/call` already enforces scope on its own
  regardless of this setting (403 `insufficient_scope`) — this only changes
  what's discoverable via `tools/list`.
- **`ToolDef.scope` accepts `null`** to explicitly state "any authenticated
  principal may call this, deliberately" — distinct from omitting `scope`
  entirely, which on a multi-scope server is now a construction-time error
  (see Upgrading above).
- **`apiTool` gets `timeoutMs`** (default 30000ms, or `false` to disable) and
  **`maxResponseBytes`** (default 1 MiB) — an upstream that never responds,
  or returns an oversized body, previously hung or unboundedly buffered the
  tool call. Both surface as `isError: true`, not a thrown exception
  `onToolError` would redact.
- **`InvalidOriginError`** (`mcp-trellis/node`) — thrown by `resolveOrigin`
  for a Host/`X-Forwarded-*` header that can't safely become an origin;
  `asNodeHandler` answers it **400**, not the generic 500 an actual
  unexpected failure gets.

### Changed

- **`requireRegisteredClients` is now enforced at `/token`'s `refresh_token`
  grant and at `/revoke`, not just at `/authorize`.** An invented public
  `client_id` that never went through `/authorize` at all could previously
  still authenticate at either. The `authorization_code` grant was never
  actually exposed by this — a redeemable code's `client_id` is bound into
  its sealed payload at `/authorize` time, where the check already ran.
- **An unrecognized `tools/call` tool name returns `-32602`
  (`JSONRPC_INVALID_PARAMS`)** instead of a successful result carrying
  `isError: true` — see Upgrading above. `ToolRegistry.call`'s own
  `isError: true` fallback for direct callers, outside the JSON-RPC
  dispatch, is unchanged.
- **`resolveOrigin` (`mcp-trellis/node`) validates through `URL`** instead of
  templating the origin string directly from headers — a Host carrying a
  path, query, fragment, embedded credentials, or a non-`http(s)`
  `X-Forwarded-Proto` is now rejected instead of silently building a
  malformed origin.
- **`parseBearer` accepts the `Bearer` scheme case-insensitively** (RFC 7235
  §2.1) — `bearer <token>` / `BEARER <token>` are now recognized, not just
  the exact-case `Bearer <token>`.
- **`readOAuthBody` rejects a duplicate form parameter and a non-scalar JSON
  field value** instead of silently keeping the last value or
  `String()`-coercing an object/array into `"[object Object]"`.
- **`/register` returns `400 invalid_client_metadata`** for malformed JSON, a
  non-object body, a non-array `redirect_uris`, or more than 10 entries —
  previously the first two silently fell back to a successful registration
  with the default callback. `redirect_uris` omitted entirely still falls
  back the same way as before.
- **`resourcePath: "/"` no longer produces a `//oauth` double slash** in the
  default `oauthPath`; `oauthPath` itself is now normalized the same way
  `resourcePath` already was (a trailing slash no longer produces
  inconsistent routes/metadata/consent-form-action paths).

### Fixed

- **Missing tool scope on `firstClientAuthError`'s auth-mismatch paths no
  longer returns faster than a real secret check** — closing a timing gap
  between "wrong auth method" / "no secret presented" (previously free) and
  every other rejection reason (already fixed-cost).
- **`validateAgainstSchema`'s `required`/`properties` use `Object.hasOwn`**
  instead of `key in record`, which also matched inherited
  `Object.prototype` members (`toString`, `constructor`, …).
- **`Access-Control-Expose-Headers: WWW-Authenticate`** is now sent — a
  browser-based MCP client previously couldn't read `WWW-Authenticate` from
  page JS even though it was on the wire, hiding the RFC 9728
  `resource_metadata` URL discovery depends on.
- **`examples/http-server.ts`, `examples/cloudflare-worker.ts`,
  `examples/multi-tenant.ts` now sign access tokens** (HMAC-SHA256 via
  WebCrypto, new `examples/signed-token.ts`) instead of encoding them as
  unsigned `base64(JSON.stringify(payload))` — the previous shape let
  anyone forge a token for any `userId`/`scope`/`resource`, a full
  authentication bypass if ever copied into something real.

### Internal

- The in-memory single-use store for auth codes and consent tickets is now
  shared (one `Map`, one throttled prune pass every 60s) instead of two
  independent, unthrottled implementations.
- Derived HKDF `CryptoKey`s (`seal`/`unseal`/`hashClientSecret`) are cached
  by `(secret, type, usage)` — a bounded 32-entry cache — instead of
  re-running `importKey` + `deriveKey` on every call.

## [1.1.1] - 2026-09-14

Behavior change worth a look before upgrading: a `tools/call` denied only for
missing scope now returns **403** instead of **401** (see below) — this
already matched the documented behavior in `docs/reference.md` and
`docs/troubleshooting.md`, the code was the one out of sync.

### Fixed

- **Consent interstitial's CSP blocked its own approval redirect in
  Chromium.** The built-in consent page's `Content-Security-Policy` set
  `form-action 'self'` only; Chromium enforces `form-action` across the
  redirect a form submission produces, not just its immediate POST target,
  so clicking Allow/Deny was silently blocked from ever reaching a
  `redirect_uri` on another origin — the common case (Claude, Gemini,
  loopback clients). The built-in page now scopes `form-action` to `'self'`
  plus the validated `redirect_uri`'s own origin; a custom `consent.render`
  setting its own CSP needs the same.
- **`mcp-trellis/node` mis-serialized a pre-parsed body-middleware body.**
  `express.urlencoded()` (and similar) hands the adapter an already-parsed
  object in `req.body`; the adapter always `JSON.stringify`-ed it regardless
  of `Content-Type`, so a form-encoded `/token` or `/consent` POST behind
  such middleware arrived as one bogus JSON-shaped form key — every OAuth
  exchange behind it silently failed at `client_id required`. Now
  re-serialized to `a=1&b=2` when `Content-Type` says
  `application/x-www-form-urlencoded`, and a stale `Content-Length` is
  dropped when the body is re-serialized.
- **`mcp-trellis/node` forwarded only the last `Set-Cookie` header.**
  `Headers.forEach` yields one `"set-cookie"` pair per cookie; calling
  `res.setHeader` once per pair made each call overwrite the previous one.
  Now sets `Set-Cookie` once via `Headers.getSetCookie()`.
- **Missing tool scope now returns 403 `insufficient_scope`, not 401**
  (RFC 6750 §3.1) — a `tools/call` from an authenticated principal that
  lacks the tool's scope was returning 401, which tells a client
  "authenticate", not "ask for a broader scope". A client implementing
  OAuth step-up on 401 re-ran the same authorize flow, got back the same
  scopes, and retried forever. `WWW-Authenticate` now carries
  `error="insufficient_scope"` and `scope="<required>"` on that response. A
  request with no principal at all (only reachable if a host explicitly adds
  `"tools/call"` to `publicMethods`) still gets a plain 401.

## [1.1.0] - 2026-09-12

Breaking for browser-origin callers — read before upgrading if a browser sends
`Origin` to `/mcp`. Also breaking for hosts that call the exported
`jsonResponse` helper with positional arguments.

### Changed

- **Browser `Origin` on MCP is fail-closed by default.** Requests that send an
  `Origin` header are rejected with **403** unless
  `allowedRequestOrigins` admits them (`["*"]` to opt out). Requests with no
  `Origin` (native / server-to-server connectors) are unchanged. Distinct from
  Node Host `allowedOrigins` on `asNodeHandler`. See [security.md](docs/security.md).
- **`jsonResponse` takes a single object** `{ data, status?, headers?, cors? }`
  instead of positional `(data, status?, headers?, options?)`. Export type
  `JsonResponseInput` from the package root.
- **npm `files` no longer ships all of `docs/`.** Published docs are
  `docs/*.md` and `docs/diagrams/**` only — launch media under `docs/launch/`
  stays out of the tarball.

### Added

- **`allowedRequestOrigins`** on `createMcpHandler` / `createMcpApp` — browser
  Origin allowlist for MCP Streamable HTTP; matching Origins are reflected in
  CORS (with `Vary: Origin`) instead of always `*`. Rejected Origins audit as
  `origin_not_allowed`.
- **JSON-RPC request shape checks** before routing: non-string `method` and
  non-scalar `id` → `-32600`; requests that omit `id` are treated as
  notifications (**202**, no body), including `ping`.
- **Refresh token `scope` (RFC 6749 §6):** optional reduced scope on the token
  request is validated against advertised scopes and forwarded as
  `RefreshAccessTokenInput.scope`. The token response `scope` comes from the
  host port only. Hosts **MUST** enforce ⊆ originally granted scopes (opaque
  refresh token — same pattern as `resource`).
- **`auditTimeoutMs` on `OAuthRouterOptions`** (default 1000ms) — `safeOAuthAudit`
  races the OAuth audit hook like MCP `safeAudit`. `createMcpApp`'s
  `auditTimeoutMs` applies to both sides.

## [1.0.0] - "Freeze"

Breaking — read before upgrading from 0.5.x.

> **Note:** this version was published manually while the CI/OIDC release
> path was being fixed and does not carry npm provenance. See
> [CONTRIBUTING.md](CONTRIBUTING.md#releasing-maintainers) — `1.0.1`+ ship
> through the hardened GitHub Actions path.

### Changed

- **`requireRegisteredClients` defaults to `true`.** Invented public
  `client_id`s are rejected unless they come from `clientStore` or this
  server's own `/register` (sealed assertion). Opt out with
  `requireRegisteredClients: false` when you intentionally accept invented
  ids. Also exposed on `createMcpApp`.
- **v1 (HMAC-only) auth codes are no longer redeemable.** Soft migration
  window from 0.4.0 closed — only `v2.` sealed codes redeem. Finish any
  rolling deploy on 0.4.x / 0.5.x before upgrading.
- **`exactOptionalPropertyTypes` enabled** in `tsconfig.build.json`.
  Optional public fields that may be assigned `undefined` are typed
  `prop?: T | undefined` (`.d.ts` shape change for consumers with the
  same flag).

### Added

- `.github/PULL_REQUEST_TEMPLATE.md` — summary, test plan, security checklist.

## [0.5.0] - "Protocol correctness and observability"

Breaking in a few places — read "Changed" before upgrading.

### Added

- **`jsonrpc` is now validated on every `/mcp` request.** A body whose
  `jsonrpc` field isn't exactly `"2.0"` (including a missing field) now
  gets `-32600`, echoing the request id when one was present. Previously
  accepted silently.
- **`MCP-Protocol-Version` header is now read and validated**, per the
  2025-06-18 spec. An unsupported value → 400. A missing value is
  accepted (the spec's own backwards-compatibility assumption for
  header-less clients). Not checked on `initialize`, which is what
  negotiates the version in the first place. Previously the header only
  appeared in the CORS allow-list — never actually read.
- **`McpHandlerOptions.auditTimeoutMs`** (default 1000ms) — `ports.audit`
  is now raced against a timeout, so a hanging sink can no longer stall a
  response indefinitely. It already couldn't fail one; "can't fail" now
  also means "can't delay past a bound." A slow sink keeps running in the
  background and can never surface as an unhandled rejection whenever it
  does finish.
- **`OAuthPorts.audit` / `McpAppAuth.audit`** — an OAuth-side metrics hook,
  mirroring the MCP-side one. `/token` and `/revoke` collapse every
  client-auth failure to one generic `invalid_client` (0.4.0's
  enumeration-oracle fix), and a rejected `codeSecret` surfaces to the
  caller only as `server_error` — this is where an operator gets the real
  reason back (`"client requires client_secret_basic, got none"`,
  `"codeSecret must be at least 32 characters"`, …) without handing it to
  an unauthenticated caller. New export: `OAuthAuditEntry`.
- **Construction-time guards on `resourcePath`/`oauthPath`** —
  `createOAuthRouter` now throws if they'd collide (shadowing one
  another) or if `resourcePath` starts with `/.well-known` (reserved for
  discovery documents).
- **`normalizeConfiguredPath`** — new export; strips a trailing slash from
  a configured path so `"/mcp/"` and `"/mcp"` behave identically.

### Changed

- **`initialize` now answers with the newest supported protocol version**
  (`2025-06-18`) when the client's requested version is missing or
  unrecognized, not the oldest (`2024-11-05`) as before.
- **401 responses now echo the real request id** instead of hardcoding
  `null`. A client correlating responses by id previously saw `null` on
  every auth/scope denial regardless of what it sent.
- **`/mcp/` (trailing slash) now routes identically to `/mcp`.**
  `canonicalResource` normalizes its `resourcePath` argument internally,
  so this fix applies everywhere it's called — `createMcpApp`'s route
  matching, `/authorize`, and `/token` all agree with each other and with
  `resourcesEqual`'s own trailing-slash handling, instead of only some of
  them normalizing and others reading a raw, unnormalized value.

## [0.4.0] - "Credentials and correctness"

Breaking in several places — read "Changed" before upgrading. No further
action needed for the auth-code format change (soft: old codes still redeem).

### Added

- **`ClientStore.secretHash`** — preferred over `verifySecret`: return a
  stored hash (from the new `hashClientSecret`) and the library does the
  comparison with the same constant-time primitive it uses everywhere else,
  instead of a host hand-rolling `stored === presented` and getting a
  timing oracle with no warning. Keyed by `codeSecret` (HKDF-derived,
  domain-separated from auth codes/consent tickets/DCR assertions) —
  deliberately not a second secret to generate and keep in sync; this
  project's whole pitch is "one secret." HMAC-SHA256, not a slow password
  hash: client secrets are high-entropy machine values, not human-chosen
  passwords, and a slow hash would burn real CPU on every token exchange
  on every runtime this library targets, Workers' request-scoped CPU
  budget included. New exports: `hashClientSecret`, `verifyClientSecret`.
- **`/revoke` accepts JSON**, matching `/token`. Previously form-only —
  a client that revoked with `Content-Type: application/json` (matching
  how it likely called `/token`) got a silent `invalid_request "token
  required"`, believing the token was dead when the request was never
  understood.
- **`apiTool`'s `onError`** — shape a non-2xx upstream response yourself.
- **RFC 6749 §4.1.2.1 error redirects at `/authorize`.** Once `redirect_uri`
  is validated, every remaining error (`unsupported_response_type`, PKCE,
  `invalid_scope`, `invalid_target`, …) now redirects to the client's own
  callback with `?error=…&error_description=…&state=…`, instead of a bare
  JSON body the connector never parses — this was silently
  connector-breaking before. `redirect_uri` validity itself, and an
  oversized `state`, stay direct JSON responses: the URI is exactly what's
  in question in the first case, and reflecting an oversized `state` back
  into its own error redirect would recreate the header-size DoS the cap
  exists to prevent in the second. New export: `buildErrorRedirectUrl`.
- **`missingObjectType`** — a schema using `properties`/`required` without
  declaring `type: "object"` (or a union including it) now throws at
  `createToolRegistry` construction under `validateArgs: true`, instead of
  silently validating nothing at those nodes. Runtime backstop: `validate.ts`
  now dispatches type-specific checks by the *value's* actual runtime
  shape rather than the schema's declared type string, so `{ properties:
  {...}, required: [...] }` is enforced against a real object even when
  reached without going through construction-time validation.
- **`type` as a union array** (`type: ["string", "null"]`) is now
  evaluated correctly — matches if the value matches *any* member.
  Previously always failed, comparing the array to a string.

### Changed

- **Auth codes are now sealed (AES-GCM), not signed-only (HMAC).** v1 codes
  were HMAC-signed but not encrypted: `userId`, `scope`, `resource`, and
  the PKCE challenge were base64url-plain inside them, readable by anyone
  who saw a code — browser history, `Referer`, proxy logs. v2 codes are
  authenticated *and* encrypted, and carry an explicit `v2.` prefix. Soft
  migration: this version reads both v1 and v2 and writes only v2, so an
  in-flight v1 code from a not-yet-upgraded instance still redeems during
  a rolling deploy. v1 reading is planned for removal in the release after
  this one — do not build anything new against it.
- **Client-auth failures at `/token` and `/revoke` collapsed to one
  generic message.** Previously up to five distinguishable
  `error_description`s ("client requires client_secret_basic",
  "client_secret required", "clientStore.verifySecret is not configured",
  "unknown client_id — this server only serves pre-registered clients", …)
  let an unauthenticated caller enumerate which `client_id`s a locked-down
  server actually knows about and how each is configured, just by reading
  error text. All five now return `invalid_client` / "client
  authentication failed". A locked-down server (`allowUnregisteredClients:
  false`) also now runs a fixed-cost dummy comparison for an unknown
  `client_id`, so the crypto-verification cost itself can't distinguish
  "unknown" from "known, wrong secret" by timing — this only runs on that
  non-default path; public-client traffic is unaffected. `/authorize`'s
  `unauthorized_client` is unchanged and stays descriptive — it's a human
  debugging a browser flow, not a bare API response.
- **`apiTool`'s default error result no longer forwards the upstream
  response body.** It's a return value, not a thrown exception, so
  `onToolError` redaction never saw it — the previous default put the raw
  upstream body straight into both the tool result and the audit log,
  which can leak internal detail, tokens, or SQL an upstream error page
  happens to echo back. Default is now status-only; use the new `onError`
  for the previous behavior (or your own redacted version of it).

## [0.3.0] - "The authorize endpoint"

Breaking. `GET /authorize` no longer redirects immediately for a resolved
session — see "Changed" below before upgrading.

### Added

- **Consent step at `/authorize`.** A resolved session no longer issues a
  code and redirects on its own; it renders an approval interstitial (built
  in, or your own via `consent.render`) and only issues a code after an
  explicit `POST ${oauthPath}/consent` approval. Closes a cross-site flow
  where an attacker-controlled page could walk a logged-in user through
  `/authorize` with an attacker-chosen `client_id`/`code_challenge`/loopback
  `redirect_uri` and catch the code with a local listener — PKCE proves
  possession by whoever holds the verifier, not by a legitimate client, so
  it does not defend against this on its own.
  - New `src/oauth/consent.ts`: `ConsentOptions.render` override,
    `preApprovedClientIds` (only honored when `clientStore` resolves the id
    — a DCR or self-invented id is never trusted to skip approval).
  - Built-in interstitial ships `Content-Security-Policy`,
    `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`,
    `Cache-Control: no-store`, and HTML-escapes every reflected value.
  - Approval tickets are sealed (see `sealed.ts` below), single-use, 5-minute
    TTL, and bound to the resolved user at redemption time.
  - Denial redirects to `redirect_uri?error=access_denied&state=…` per
    RFC 6749 §4.1.2.1, instead of a bare JSON error.
- **`src/oauth/sealed.ts`** — AES-GCM-256 sealing with an HKDF-derived,
  per-type key and the type bound in as AEAD associated data. Domain
  separation is structural: a consent ticket cannot unseal as a client
  assertion or an auth code, and vice versa. Shared by the consent ticket
  and DCR client-id binding below; auth codes migrate onto it in 0.4.0.
- **DCR `client_id` is now bound to its own `redirect_uris`.** `/register`
  seals the validated `redirect_uris` into the issued `client_id` itself —
  zero storage, no `clientStore` required. `/authorize` unseals a sealed id
  and validates against that list instead of the global allowlist; a
  self-invented id keeps today's behavior unless `requireRegisteredClients`
  is set. This does not by itself close the consent gap above — an attacker
  can still register their own `client_id` — but it does stop a substituted
  `redirect_uri` on a *legitimate* connector's id, and it is a direct
  stepping stone to CIMD.
  - New `OAuthRouterOptions.requireRegisteredClients` (default `false`):
    reject any `client_id` that isn't `clientStore`-resolved or
    self-issued via `/register`.
- **`OAuthRouterOptions.defaultScopes`** — required at construction once
  `scopes` advertises more than one entry; names what an omitted `scope`
  request grants instead of silently granting everything advertised.
- **Request body size limits** — new `src/http/body.ts`
  (`DEFAULT_MCP_BODY_LIMIT` 1 MiB, `DEFAULT_OAUTH_BODY_LIMIT` 64 KiB).
  Rejects early on an oversized `Content-Length`, and aborts mid-stream for
  a chunked body with no declared length. Applied to `/mcp`, `/token`,
  `/revoke`, and `/register` (413 `payload_too_large` /
  `Request too large`).

### Changed

- **`codeSecret` is validated.** Minimum 32 characters; the exact literals
  this package's own docs/examples publish are denylisted by name. A
  string form throws at `createOAuthRouter` construction; a function form
  is validated on every call. This is a full authorization-bypass key —
  a weak or copy-pasted value was previously silently accepted.
- **Loopback redirect allowlist narrowed** (`src/oauth/redirect.ts`):
  `localhost` is no longer accepted (RFC 8252 §8.3 — it's DNS-resolvable,
  not a loopback guarantee); `https:` loopback is no longer accepted
  (RFC 8252 native-app loopback redirects are `http:` only). A
  `redirect_uri` carrying a fragment or embedded credentials is now
  rejected outright, for every allowlist predicate, not only loopback.
- **`timingSafeEqual("", "")` now returns `false`.** Previously returned
  `true` (the comparison loop never runs on two empty strings, and the
  zero-length seed folds to `0`). This is a public export
  (`export { timingSafeEqual } from "mcp-trellis"`); a host comparing a
  presented secret against an unset (`""`) stored one no longer
  authenticates.
- `state` is capped at 2048 characters at `/authorize` — it's reflected
  into a `Location` header on every redirect.

### Fixed

- **`asNodeHandler` sent no response on an oversized body.** `readNodeBody`
  called `req.destroy()` — an abortive socket close — *before* the 413
  response was written, racing the response bytes against the socket
  teardown. On a real connection this reliably turned a clean 413 into an
  ECONNRESET the client saw as a network error, not an HTTP response,
  defeating the body-size cap's entire purpose. Found by the e2e suite over
  a real socket (`test/e2e/http.test.ts`), which unit tests couldn't catch
  since they call the adapter functions directly without a live connection.
  `readNodeBody` no longer destroys the socket itself; `asNodeHandler`
  destroys it one tick after the response is sent, once the bytes are
  already handed to the socket.

### Deferred

~~`exactOptionalPropertyTypes`~~ — enabled in 1.0.0.


## [0.2.2] - "Ground truth"

No `src/` behavior change. Infrastructure and test coverage only.

### Added

- Shared OAuth test harness (`test/helpers/`) normalizing `McpApp`,
  `OAuthRouter`, and a real socket behind one `fetch`-shaped interface, so
  router-level and e2e tests can share assertions.
- `test/oauth.scope.test.ts` — unit, HTTP-level, and `mintAccessToken`
  grant-binding coverage for `src/oauth/scope.ts` (previously untested).
- `test/oauth.token.test.ts` — HTTP-level coverage for `firstAuthCodeMismatch`
  (`redirect_uri`/`client_id` mismatch), PKCE verifier edge cases, code
  replay, and forged-expiry codes.
- `test/oauth.authorize.test.ts` — coverage for the `loginUrl` guard
  (`javascript:`/unparsable → 500, relative → same-origin 302).
- Hostile-URI table in `test/oauth.redirect.test.ts` (~20 rows covering
  subdomain/userinfo confusion, path traversal, IPv4 shorthand/decimal
  normalization, non-http(s) schemes, and the `http://localhost/cb` pin
  for the upcoming loopback-tightening change).
- Malformed-JSON, missing-`jsonrpc`, and unknown-tool-name coverage in
  `test/dispatch.test.ts`.
- `SECURITY.md` and `.github/ISSUE_TEMPLATE/config.yml` (private
  vulnerability reporting via GitHub Security Advisories).
- `npm run test:coverage` (Node built-in `--experimental-test-coverage`,
  85% line / 75% branch thresholds, enforced on the Node 22 CI leg).
- `.github/dependabot.yml`, `CODEOWNERS`.
- Biome as the sole lint/format devDependency (`npm run lint`).

### Changed

- `.github/workflows/publish.yml` — npm trusted publishing (OIDC) instead
  of a long-lived `NPM_TOKEN`; publishes with `--provenance`.
- `.github/workflows/ci.yml` — explicit `permissions`, a
  `concurrency` group, and actions pinned to full commit SHAs.
- `tsconfig.build.json` — `noUncheckedIndexedAccess`, `noImplicitOverride`,
  `verbatimModuleSyntax`; fixed three latent bugs this surfaced in
  `src/adapters/node.ts`, `src/mcp/validate.ts`, and `src/oauth/codes.ts`.

## [0.2.1] - Prior release

See git history.
