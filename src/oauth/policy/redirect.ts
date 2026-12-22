export const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";

/** ChatGPT's stable connector redirect. */
export const CHATGPT_CALLBACK = "https://chatgpt.com/connector_platform_oauth_redirect";

/**
 * ChatGPT's per-connector redirect, `https://chatgpt.com/connector/oauth/{id}`.
 * The id is minted per connector, so it can't be listed ahead of time. Matched
 * against the raw string: one id segment, no port, query or fragment.
 */
const CHATGPT_CONNECTOR_CALLBACK =
  /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{1,128}$/;

/**
 * Meta Muse's hosted callbacks. Taken from connectors that work with Muse, not from a list Meta
 * publishes. ponytail: a new Muse host needs a new entry here; until then, `extraRedirectUris`.
 */
export const MUSE_CALLBACKS = [
  "https://agent.meta.ai/api/hatch/oauth/callback",
  "https://muse.ai/api/hatch/oauth/callback",
  "https://muse.ai/connect/oauth-callback",
] as const;

export type RedirectAllowlistOptions = {
  /** Extra exact-match redirect URIs. */
  extra?: string[];
  /**
   * Allow `http:` loopback hosts — `127.0.0.1`, `[::1]` (any port). Default
   * true. `localhost` is deliberately not included: RFC 8252 §8.3 — it's
   * DNS-resolvable, so it isn't a loopback guarantee. `https:` is likewise
   * excluded — RFC 8252 native-app loopback redirects are `http:` only.
   */
  allowLoopback?: boolean;
  /** Allow the Claude.ai Custom Connector callback. Default true. */
  allowClaude?: boolean;
  /** Allow ChatGPT's per-connector callback (`/connector/oauth/{id}`). Default false. */
  allowChatgptConnector?: boolean;
};

type RedirectPredicate = (uri: string, options: RedirectAllowlistOptions) => boolean;

const isClaudeCallback: RedirectPredicate = (uri, options) =>
  options.allowClaude !== false && uri === CLAUDE_CALLBACK;

const isChatgptConnectorCallback: RedirectPredicate = (uri, options) =>
  options.allowChatgptConnector === true && CHATGPT_CONNECTOR_CALLBACK.test(uri);

const isExtraAllowed: RedirectPredicate = (uri, options) => Boolean(options.extra?.includes(uri));

/**
 * WHATWG URL keeps IPv6 hosts bracketed, so `[::1]` is the parsed hostname.
 * `http://127.1/cb` and `http://2130706433/cb` normalize to `127.0.0.1` here
 * and are genuinely loopback; `0.0.0.0` is not, and is deliberately absent.
 */
export const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]"]);

const isLoopbackHttp: RedirectPredicate = (uri, options) => {
  if (options.allowLoopback === false) return false;
  try {
    const parsed = new URL(uri);
    if (parsed.protocol !== "http:") return false;
    return LOOPBACK_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
};

const REDIRECT_PREDICATES: RedirectPredicate[] = [
  isClaudeCallback,
  isChatgptConnectorCallback,
  isExtraAllowed,
  isLoopbackHttp,
];

/** RFC 6749 forbids a fragment in redirect_uri; embedded credentials are never legitimate. */
const carriesFragmentOrCredentials = (uri: string): boolean => {
  try {
    const parsed = new URL(uri);
    return parsed.hash !== "" || parsed.username !== "" || parsed.password !== "";
  } catch {
    return false;
  }
};

/**
 * Whitespace but a plain space, and Unicode's `Other` category (control, bidi, zero-width). The URL
 * parser drops some, so such a URI would pass an allowlist and then forge a log line or reorder what
 * a person reads. A plain space is left alone: the parser encodes it, and a client may send it
 * unencoded. Not every character that draws nothing is here: U+3164, U+115F, U+034F, U+FE0F pass.
 */
export const hasHiddenCharacter = (uri: string): boolean => /[^\S ]|\p{C}/u.test(uri);

export const isAllowedRedirectUri = (
  uri: string,
  options: RedirectAllowlistOptions = {},
): boolean => {
  if (hasHiddenCharacter(uri) || carriesFragmentOrCredentials(uri)) return false;
  return REDIRECT_PREDICATES.some((predicate) => predicate(uri, options));
};

/**
 * A client bound to a known redirect-URI list — either pre-registered via `clientStore`, or a sealed
 * assertion this server itself issued via `/register` (see `sealed.ts`). Unbound clients fall back to
 * the global allowlist, unless `requireRegisteredClients` forbids that entirely.
 */
export const redirectAllowed = (
  redirectUri: string,
  boundRedirectUris: string[] | null,
  allowlist: RedirectAllowlistOptions | undefined,
): boolean => {
  if (!redirectUri || hasHiddenCharacter(redirectUri)) return false;
  if (boundRedirectUris) return boundRedirectUris.includes(redirectUri);
  return isAllowedRedirectUri(redirectUri, allowlist);
};
