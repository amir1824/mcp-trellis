/**
 * RFC 7591 Dynamic Client Registration — `POST ${oauthPath}/register`.
 *
 * Zero storage: the issued `client_id` is a sealed assertion of the validated
 * `redirect_uris` (see `sealed.ts`). Unauthenticated callers can still mint
 * their own id; consent + `requireRegisteredClients` address impersonation.
 */

import { DEFAULT_OAUTH_BODY_LIMIT, readBoundedText } from "../../http/body.js";
import { jsonResponse, POST_ONLY, requireHttpMethod } from "../../http/http.js";
import { isJsonObject } from "../../util/json.js";
import { safeOAuthAudit } from "../audit.js";
import { grantTypesOf, oauthError, resolveSecrets } from "../config.js";
import { HTTP_STATUS, MAX_CLIENT_REDIRECT_URIS, OAUTH_ERRORS } from "../constants.js";
import { seal } from "../crypto/sealed.js";
import { redirectUrisForAudit } from "../policy/redact.js";
import { CLAUDE_CALLBACK, isAllowedRedirectUri } from "../policy/redirect.js";
import { readBodyOrError } from "../policy/reqbody.js";
import type { ClientAssertion, OAuthRouterOptions } from "../types.js";

/**
 * Malformed JSON or a non-object body is an error, never "no redirect_uris
 * supplied" — that would silently register the Claude-callback default for
 * a request that was never understood.
 */
const parseRegisterBody = (text: string): Record<string, unknown> | Response => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  return isJsonObject(parsed)
    ? parsed
    : oauthError(
        OAUTH_ERRORS.invalidClientMetadata,
        HTTP_STATUS.badRequest,
        "request body must be a JSON object",
      );
};

/** The allowed, non-empty `redirect_uris` to seal, or the error explaining why there are none. */
const resolveRegisterRedirectUris = (
  body: Record<string, unknown>,
  options: OAuthRouterOptions,
): string[] | Response => {
  const raw = body.redirect_uris;
  if (raw === undefined) {
    // Fall back to the Claude callback only if this server's own allowlist
    // accepts it — never advertise a redirect_uri `/authorize` would reject
    // (e.g. `clients` without `"claude"`, where `allowClaude` is false).
    return isAllowedRedirectUri(CLAUDE_CALLBACK, options.redirect)
      ? [CLAUDE_CALLBACK]
      : oauthError(
          OAUTH_ERRORS.invalidRedirectUri,
          HTTP_STATUS.badRequest,
          "redirect_uris required — this server has no default redirect_uri",
        );
  }

  if (!Array.isArray(raw)) {
    return oauthError(
      OAUTH_ERRORS.invalidClientMetadata,
      HTTP_STATUS.badRequest,
      "redirect_uris must be an array",
    );
  }
  if (raw.length > MAX_CLIENT_REDIRECT_URIS) {
    return oauthError(
      OAUTH_ERRORS.invalidClientMetadata,
      HTTP_STATUS.badRequest,
      `redirect_uris must have at most ${MAX_CLIENT_REDIRECT_URIS} entries`,
    );
  }
  // Never `String(entry)`: it throws on some objects, and turns a nested array into a URI.
  const allowed = raw.filter(
    (uri): uri is string => typeof uri === "string" && isAllowedRedirectUri(uri, options.redirect),
  );
  return allowed.length > 0
    ? allowed
    : oauthError(
        OAUTH_ERRORS.invalidRedirectUri,
        HTTP_STATUS.badRequest,
        "no allowed redirect_uris",
      );
};

/**
 * Zero storage: the client_id *is* the registration record — a sealed,
 * self-verifying assertion of the redirect_uris just validated, which
 * `/authorize` binds the client to. Always sealed with the primary
 * `codeSecret`, so new ids verify with the fewest keys going forward.
 */
const issueRegistration = async (
  request: Request,
  options: OAuthRouterOptions,
  redirectUris: string[],
): Promise<Response> => {
  const secrets = await resolveSecrets(options.ports, request);
  const issuedAt = Math.floor(Date.now() / 1000);
  const clientId = await seal(secrets[0], "client", {
    redirectUris,
    iat: issuedAt,
  } satisfies ClientAssertion);

  // RFC 7591 §3.2.1: a successful registration is 201 Created.
  return jsonResponse({
    status: 201,
    data: {
      client_id: clientId,
      client_id_issued_at: issuedAt,
      token_endpoint_auth_method: "none",
      redirect_uris: redirectUris,
      grant_types: grantTypesOf(options.ports),
      response_types: ["code"],
    },
  });
};

type Validated = { result: string[] | Response; requested?: unknown };

const validateRegistration = async (
  request: Request,
  options: OAuthRouterOptions,
): Promise<Validated> => {
  const text = await readBodyOrError(
    () => readBoundedText(request, DEFAULT_OAUTH_BODY_LIMIT),
    OAUTH_ERRORS.invalidClientMetadata,
  );
  if (text instanceof Response) return { result: text };

  const body = parseRegisterBody(text);
  if (body instanceof Response) return { result: body };

  return { result: resolveRegisterRedirectUris(body, options), requested: body.redirect_uris };
};

/** The caller's answer is unchanged; the operator also learns which callbacks were asked for. */
const auditRefusal = async (
  options: OAuthRouterOptions,
  refusal: Response,
  requested: unknown,
): Promise<void> => {
  if (!options.ports.audit) return;
  const { error_description: why } = (await refusal.clone().json()) as {
    error_description?: string;
  };
  const uris = redirectUrisForAudit(requested);
  const list = uris.length > 0 ? `: ${uris.join(" ")}` : "";
  const reason = `${why ?? "registration refused"}${list}`;
  await safeOAuthAudit(options, { event: "register_rejected", reason });
};

/** A client may go on to use a callback that was dropped here, and be refused at `/authorize`. */
const auditDroppedRedirects = async (
  options: OAuthRouterOptions,
  accepted: string[],
  requested: unknown,
): Promise<void> => {
  if (!options.ports.audit || !Array.isArray(requested)) return;
  const dropped = redirectUrisForAudit(requested.filter((uri) => !accepted.includes(uri)));
  if (dropped.length === 0) return;
  await safeOAuthAudit(options, {
    event: "register_redirects_dropped",
    reason: `registered without: ${dropped.join(" ")}`,
  });
};

export const handleRegister = async (
  request: Request,
  options: OAuthRouterOptions,
): Promise<Response> => {
  const methodError = requireHttpMethod(request, POST_ONLY);
  if (methodError) return methodError;

  const { result, requested } = await validateRegistration(request, options);
  if (!(result instanceof Response)) {
    await auditDroppedRedirects(options, result, requested);
    return issueRegistration(request, options, result);
  }

  await auditRefusal(options, result, requested);
  return result;
};
