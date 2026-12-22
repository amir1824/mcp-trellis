/**
 * Invoke `ports.audit`, swallowing any failure and racing it against
 * `auditTimeoutMs` — the OAuth-side twin of `methods.ts`'s `safeAudit`.
 * A hanging sink must not stall `/token` or `/authorize` error responses.
 */

import { DEFAULT_AUDIT_TIMEOUT_MS, runAuditBounded } from "../http/http.js";
import { clipLine } from "../util/clip.js";
import { type CimdFailure, formatCimdFailure } from "./cimd/failure.js";
import { unsealAny } from "./crypto/sealed.js";
import type {
  ClientAssertion,
  OAuthAuditEntry,
  OAuthErrorInfo,
  OAuthRouterOptions,
} from "./types.js";

/**
 * Longest `clientId` / `reason` an audit sink is handed. Both can carry
 * caller-chosen text (`client_id` is read straight off an unauthenticated
 * request, up to the 64 KiB body cap), and a sink writing to a database or log
 * pipeline should not have to defend itself against that.
 */
const MAX_AUDIT_FIELD_LENGTH = 512;

export const safeOAuthAudit = async (
  options: OAuthRouterOptions,
  entry: OAuthAuditEntry,
): Promise<void> => {
  const audit = options.ports.audit;
  if (!audit) return;

  const bounded: OAuthAuditEntry = {
    ...entry,
    ...(entry.clientId !== undefined
      ? { clientId: clipLine(entry.clientId, MAX_AUDIT_FIELD_LENGTH) }
      : {}),
    reason: clipLine(entry.reason, MAX_AUDIT_FIELD_LENGTH),
  };
  await runAuditBounded(() => audit(bounded), options.auditTimeoutMs ?? DEFAULT_AUDIT_TIMEOUT_MS);
};

/**
 * Fires `legacy_code_secret_used` when a value was recovered with a
 * rotation-array entry other than the primary (`keyIndex > 0`) — the signal
 * every codeSecret rotation site (`/authorize`, `/consent`, `/token`,
 * `firstClientAuthError`) uses to tell an operator which old keys are still
 * live. A no-op for the common case (`keyIndex === 0`, or none at all).
 */
export const auditLegacyKeyUsage = async (
  options: OAuthRouterOptions,
  usage: { clientId: string; keyIndex: number | null | undefined; source: string },
): Promise<void> => {
  if (!usage.keyIndex) return;
  await safeOAuthAudit(options, {
    event: "legacy_code_secret_used",
    clientId: usage.clientId,
    reason: `${usage.source} with codeSecret[${usage.keyIndex}]`,
  });
};

/**
 * This server's own `/register` assertion for `clientId`, or null. A value recovered with
 * a rotation-array key is audited, so every site that unseals one reports it the same way.
 */
export const unsealClientAssertionAudited = async (
  options: OAuthRouterOptions,
  clientId: string,
  secrets: readonly [string, ...string[]],
): Promise<ClientAssertion | null> => {
  const unsealed = await unsealAny<ClientAssertion>(secrets, "client", clientId);
  await auditLegacyKeyUsage(options, {
    clientId,
    keyIndex: unsealed?.keyIndex,
    source: "client assertion unsealed",
  });
  return unsealed?.value ?? null;
};

/**
 * Operator-only record of why a CIMD `client_id` did not resolve; the connector
 * is always answered with the same generic `unauthorized_client`.
 */
export const auditCimdFailure = (
  options: OAuthRouterOptions,
  input: { clientId: string; endpoint: "authorize" | "token/revoke"; failure: CimdFailure },
): Promise<void> =>
  safeOAuthAudit(options, {
    event: "cimd_resolve_failed",
    clientId: input.clientId,
    reason: `${formatCimdFailure(input.failure)} (${input.endpoint})`,
  });

/**
 * Operator-side copy of an `/authorize` refusal that goes back to the client's own callback, where
 * nothing else on this server shows it.
 */
export const auditAuthorizeRejection = (
  options: OAuthRouterOptions,
  clientId: string,
  { code, description }: OAuthErrorInfo,
): Promise<void> =>
  safeOAuthAudit(options, {
    event: "authorize_rejected",
    clientId,
    reason: `${code}: ${description}`,
  });
