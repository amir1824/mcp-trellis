import { GET_ONLY, requireHttpMethod } from "../../http/http.js";
import {
  auditAuthorizeRejection,
  auditCimdFailure,
  unsealClientAssertionAudited,
} from "../audit.js";
import { cimdFetchOpts, isCimdClientId, resolveCimdOutcome } from "../cimd/cimd.js";
import type { CimdDocument } from "../cimd/types.js";
import {
  advertisedScopes,
  defaultScopes,
  oauthError,
  registeredClientsRequired,
  resolveSecrets,
  unregisteredClientError,
  unregisteredClientsAllowed,
} from "../config.js";
import { HTTP_STATUS, OAUTH_ERRORS, UNREGISTERED_CLIENT_MESSAGE } from "../constants.js";
import { issueAuthCode } from "../crypto/codes.js";
import { redirectAllowed } from "../policy/redirect.js";
import { canonicalResource, resourceErrorInfo } from "../policy/resource.js";
import {
  formatScope,
  requestedScopes,
  scopeErrorInfo,
  withoutOfflineAccess,
} from "../policy/scope.js";
import type {
  OAuthErrorInfo,
  OAuthRouterOptions,
  OAuthUser,
  RegisteredClient,
  ResolvedOAuthRouterOptions,
} from "../types.js";
import { type Callback, codeRedirect, errorRedirect, secureRedirect } from "./callback.js";
import { describeClient } from "./consent/client-identity.js";
import { isPreApproved, issueConsentTicket, renderConsent } from "./consent/handler.js";

/** BASE64URL(SHA-256(verifier)) without padding is always exactly 43 characters. */
const S256_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
/** Reflected into `Location` on denial — an unbounded `state` is a header-size DoS knob. */
const MAX_STATE_LENGTH = 2048;
/** The refusal for a `client_id` this server does not serve. */
const UNAUTHORIZED_CLIENT_DENIAL = {
  code: OAUTH_ERRORS.unauthorizedClient,
  status: HTTP_STATUS.badRequest,
} as const;

const redirectToLogin = (request: Request, url: URL, options: OAuthRouterOptions): Response => {
  const next = `${url.pathname}${url.search}`;
  const login = options.ports.loginUrl(request, next);
  let loginTarget: URL;
  try {
    loginTarget = new URL(login, url.origin);
  } catch {
    return oauthError(
      OAUTH_ERRORS.invalidRequest,
      HTTP_STATUS.internalServerError,
      "loginUrl must be absolute or same-origin relative",
    );
  }
  if (loginTarget.protocol !== "http:" && loginTarget.protocol !== "https:") {
    return oauthError(
      OAUTH_ERRORS.invalidRequest,
      HTTP_STATUS.internalServerError,
      "loginUrl must be absolute or same-origin relative",
    );
  }
  return secureRedirect(loginTarget.toString());
};

type AuthorizeClient = {
  registered: RegisteredClient | null;
  boundRedirectUris: string[] | null;
  /** Set only for a CIMD client; its name and host reach the consent screen. */
  cimdDoc?: CimdDocument | undefined;
};

/**
 * Resolves `client_id` against `clientStore`, this server's own sealed
 * `/register` assertions, and (when enabled) CIMD — in that order — and
 * rejects when none recognize it and the config requires one to. A sealed
 * assertion binds its own `redirectUris` like a pre-registered client,
 * without ever touching storage.
 */
const resolveAuthorizeClient = async (
  options: OAuthRouterOptions,
  clientId: string,
  secrets: readonly [string, ...string[]],
): Promise<AuthorizeClient | Response> => {
  const registered = (await options.ports.clientStore?.get(clientId)) ?? null;
  // A router that does not serve unknown clients (no `/register` route, and
  // `/token` rejects any id `clientStore` does not know) must not honour a
  // sealed DCR assertion minted by a sibling instance sharing the codeSecret,
  // nor fetch a CIMD document, for a client it would reject one step later.
  if (!registered && !unregisteredClientsAllowed(options)) {
    const rejection = unregisteredClientError(options, UNAUTHORIZED_CLIENT_DENIAL);
    if (rejection) return rejection;
  }
  const assertion = registered
    ? null
    : await unsealClientAssertionAudited(options, clientId, secrets);
  const isCimdId = options.cimd === true && isCimdClientId(clientId);
  const cimdDoc =
    !registered && !assertion && isCimdId ? await resolveCimdDocument(options, clientId) : null;

  if (!registered && !assertion && !cimdDoc) {
    const unknown = unknownClientError(options, isCimdId);
    if (unknown) return unknown;
  }
  return {
    registered,
    boundRedirectUris:
      registered?.redirectUris ?? assertion?.redirectUris ?? cimdDoc?.redirect_uris ?? null,
    cimdDoc: cimdDoc ?? undefined,
  };
};

/** The CIMD document for `clientId`, auditing (not surfacing) why it could not be resolved. */
const resolveCimdDocument = async (
  options: OAuthRouterOptions,
  clientId: string,
): Promise<CimdDocument | null> => {
  const outcome = await resolveCimdOutcome(clientId, cimdFetchOpts(options));
  if ("doc" in outcome) return outcome.doc;
  await auditCimdFailure(options, { clientId, endpoint: "authorize", failure: outcome.failure });
  return null;
};

/** The rejection for a `client_id` nothing resolved, or null when the config admits it. */
const unknownClientError = (options: OAuthRouterOptions, isCimdId: boolean): Response | null => {
  // `resolveAuthorizeClient` already answered the `allowUnregisteredClients: false` case.
  if (isCimdId) {
    return oauthError(
      OAUTH_ERRORS.unauthorizedClient,
      HTTP_STATUS.badRequest,
      "CIMD client_id could not be resolved",
    );
  }
  if (!registeredClientsRequired(options)) return null;
  return oauthError(
    OAUTH_ERRORS.unauthorizedClient,
    HTTP_STATUS.badRequest,
    UNREGISTERED_CLIENT_MESSAGE,
  );
};

/**
 * Pre-trust tier: `redirect_uri` is not yet verified as belonging to a
 * legitimate party, so these two stay direct JSON responses. Redirecting
 * here is exactly the open-redirect risk RFC 6749 §4.1.2.1 exists to
 * avoid — the URI itself is what's in question. An oversized `state` is
 * included in this tier too, for a narrower reason: reflecting it back
 * into the error redirect it would otherwise trigger recreates the
 * header-size DoS the cap exists to prevent, on the one input the cap
 * can't safely echo.
 */
const firstPreTrustError = (
  callback: Callback,
  boundRedirectUris: string[] | null,
  options: OAuthRouterOptions,
): Response | null => {
  if (!redirectAllowed(callback.redirectUri, boundRedirectUris, options.redirect)) {
    return oauthError(OAUTH_ERRORS.invalidRequest, HTTP_STATUS.badRequest, "invalid redirect_uri");
  }
  if (callback.state.length > MAX_STATE_LENGTH) {
    return oauthError(
      OAUTH_ERRORS.invalidRequest,
      HTTP_STATUS.badRequest,
      `state must be at most ${MAX_STATE_LENGTH} characters`,
    );
  }
  return null;
};

/** One `/authorize` request once `client_id` is known. */
type AuthorizeContext = {
  url: URL;
  callback: Callback;
  expectedResource: string;
};

type ValidatedAuthorizeRequest = {
  codeChallenge: string;
  granted: string[];
};

/**
 * Post-trust tier: `redirect_uri` is now trusted, so the caller sends every
 * remaining error back to the client's own callback per RFC 6749 §4.1.2.1
 * instead of a bare JSON body the connector never parses.
 */
const validateAuthorizeRequest = (
  { url, expectedResource }: AuthorizeContext,
  options: OAuthRouterOptions,
): ValidatedAuthorizeRequest | OAuthErrorInfo => {
  const responseType = url.searchParams.get("response_type") ?? "";
  if (responseType !== "code") {
    return {
      code: OAUTH_ERRORS.unsupportedResponseType,
      description: "response_type must be code",
    };
  }

  const codeChallenge = url.searchParams.get("code_challenge") ?? "";
  // RFC 7636 defaults an absent method to `plain`; this AS only supports
  // S256, so an absent method is read as S256 for client compatibility —
  // a plain-style challenge then fails the shape check below anyway.
  const challengeMethod = url.searchParams.get("code_challenge_method") ?? "S256";
  if (!codeChallenge || challengeMethod !== "S256") {
    return {
      code: OAUTH_ERRORS.invalidRequest,
      description: "PKCE S256 code_challenge required",
    };
  }
  if (!S256_CHALLENGE.test(codeChallenge)) {
    return {
      code: OAUTH_ERRORS.invalidRequest,
      description: "code_challenge must be a base64url SHA-256 digest (43 characters)",
    };
  }

  const resourceIssue = resourceErrorInfo(url.searchParams.get("resource") ?? "", expectedResource);
  if (resourceIssue) return resourceIssue;

  const advertised = advertisedScopes(options);
  const requested = requestedScopes(url.searchParams.get("scope") ?? "", defaultScopes(options));
  const granted = withoutOfflineAccess(requested, advertised);
  return scopeErrorInfo(granted, advertised) ?? { codeChallenge, granted };
};

/** Everything issuing a code or rendering consent needs, once every prior check has passed. */
type AuthorizeOutcomeInput = ValidatedAuthorizeRequest & {
  context: AuthorizeContext;
  clientId: string;
  registered: RegisteredClient | null;
  cimdDoc?: CimdDocument | undefined;
  user: OAuthUser;
};

/** Pre-approved clients skip straight to a code; everyone else gets a consent ticket. */
const issueAuthorizeOutcome = async (
  options: ResolvedOAuthRouterOptions,
  secrets: readonly [string, ...string[]],
  { context, clientId, registered, cimdDoc, user, codeChallenge, granted }: AuthorizeOutcomeInput,
): Promise<Response> => {
  const { callback, expectedResource } = context;
  const grant = {
    clientId,
    redirectUri: callback.redirectUri,
    codeChallenge,
    userId: user.id,
    resource: expectedResource,
    scope: formatScope(granted),
  };

  if (isPreApproved(options, clientId, registered)) {
    return codeRedirect(callback, await issueAuthCode(secrets[0], grant));
  }

  const ticket = await issueConsentTicket(secrets[0], { ...grant, state: callback.state });
  return renderConsent(options, {
    clientId,
    registeredClient: registered,
    redirectUri: callback.redirectUri,
    scope: granted,
    resource: expectedResource,
    user,
    ticket,
    oauthPath: options.oauthPath,
    ...describeClient({ clientId, redirectUri: callback.redirectUri, cimdDoc }),
  });
};

export const handleAuthorize = async (
  request: Request,
  options: ResolvedOAuthRouterOptions,
): Promise<Response> => {
  const methodError = requireHttpMethod(request, GET_ONLY);
  if (methodError) return methodError;

  const url = new URL(request.url);
  const expectedResource = canonicalResource(url.origin, options.resourcePath);

  const clientId = url.searchParams.get("client_id") ?? "";
  if (!clientId) {
    return oauthError(OAUTH_ERRORS.invalidRequest, HTTP_STATUS.badRequest, "client_id required");
  }

  const secrets = await resolveSecrets(options.ports, request);
  const clientResolution = await resolveAuthorizeClient(options, clientId, secrets);
  if (clientResolution instanceof Response) return clientResolution;
  const { registered, boundRedirectUris, cimdDoc } = clientResolution;

  const callback: Callback = {
    redirectUri: url.searchParams.get("redirect_uri") ?? "",
    state: url.searchParams.get("state") ?? "",
    issuer: url.origin,
  };
  const preTrustError = firstPreTrustError(callback, boundRedirectUris, options);
  if (preTrustError) return preTrustError;

  const context: AuthorizeContext = { url, callback, expectedResource };
  const validated = validateAuthorizeRequest(context, options);
  if ("code" in validated) {
    await auditAuthorizeRejection(options, clientId, validated);
    return errorRedirect(callback, validated.code, validated.description);
  }

  const user = await options.ports.resolveUser(request);
  if (!user) return redirectToLogin(request, url, options);

  return issueAuthorizeOutcome(options, secrets, {
    ...validated,
    context,
    clientId,
    registered,
    cimdDoc,
    user,
  });
};
