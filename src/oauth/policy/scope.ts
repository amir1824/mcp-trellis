/** OAuth scope handling — space-delimited sets (RFC 6749 §3.3). */

import { clipText } from "../../util/clip.js";
import { oauthError } from "../config.js";
import { HTTP_STATUS, OAUTH_ERRORS } from "../constants.js";
import type { OAuthErrorInfo } from "../types.js";

export const parseScope = (raw: string): string[] =>
  raw
    .split(" ")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

export const formatScope = (scopes: string[]): string => scopes.join(" ");

/**
 * Scopes the client asked for, or `fallback` when `scope` is omitted —
 * `fallback` is the full advertised set only for single-scope servers; see
 * `defaultScopes`/`assertScopeConfig` in `config.ts` for the multi-scope rule.
 * Duplicates are collapsed so the granted string is stable.
 */
export const requestedScopes = (raw: string, fallback: string[]): string[] => {
  const parsed = raw ? parseScope(raw) : [...fallback];
  return [...new Set(parsed)];
};

/** OpenID Connect's request for a refresh token; whether one is issued is the host's choice. */
const OFFLINE_ACCESS = "offline_access";

/**
 * The request without `offline_access`, which some connectors add on their own (Meta Muse) and which
 * names no permission here. Kept when the server advertises it, and when nothing else was asked for,
 * so that such a request is refused rather than granted as an empty scope.
 */
export const withoutOfflineAccess = (requested: string[], advertised: string[]): string[] => {
  if (advertised.includes(OFFLINE_ACCESS)) return requested;
  const rest = requested.filter((scope) => scope !== OFFLINE_ACCESS);
  return rest.length > 0 ? rest : requested;
};

/** The refused scope is echoed into a `Location` header, so its length is capped like `state`'s. */
const MAX_ECHOED_SCOPE_LENGTH = 200;

/**
 * Any scope outside the advertised set → invalid_scope. Info-only variant
 * — see `resource.ts`'s `resourceErrorInfo` for why this isn't a
 * `Response` directly: `/authorize` needs to redirect this, not return it.
 */
export const scopeErrorInfo = (
  requested: string[],
  advertised: string[],
): OAuthErrorInfo | null => {
  const unknown = requested.find((scope) => !advertised.includes(scope));
  return unknown === undefined
    ? null
    : {
        code: OAUTH_ERRORS.invalidScope,
        description: `unsupported scope: ${clipText(unknown, MAX_ECHOED_SCOPE_LENGTH, "…")}`,
      };
};

/** Any scope outside the advertised set → invalid_scope. */
export const firstScopeError = (requested: string[], advertised: string[]): Response | null => {
  const issue = scopeErrorInfo(requested, advertised);
  return issue ? oauthError(issue.code, HTTP_STATUS.badRequest, issue.description) : null;
};
