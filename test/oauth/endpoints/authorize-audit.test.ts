import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { OAuthAuditEntry } from "../../../src/oauth/types.js";
import { expectOAuthRedirectError } from "../../helpers/http.js";
import {
  type AuthorizeOverrides,
  authorize,
  DEFAULT_CLIENT_ID,
  VALID_S256_CHALLENGE,
} from "../../helpers/oauth.js";
import { stubPorts } from "../../helpers/ports.js";
import { createOAuthRouter } from "../../helpers/router.js";

const authorizeAudited = async (
  overrides: AuthorizeOverrides,
  challenge = VALID_S256_CHALLENGE,
) => {
  const audits: OAuthAuditEntry[] = [];
  const router = createOAuthRouter({
    ports: stubPorts({ audit: (entry) => void audits.push(entry) }),
  });
  const response = await authorize(router, challenge, overrides);
  return { response, audits };
};

const rejected = (reason: string): OAuthAuditEntry[] => [
  { event: "authorize_rejected", clientId: DEFAULT_CLIENT_ID, reason },
];

describe("auditing a refusal sent back to the client's callback", () => {
  it("records a missing resource", async () => {
    const { response, audits } = await authorizeAudited({ resource: null });

    expectOAuthRedirectError(response, "invalid_request");
    assert.deepEqual(audits, rejected("invalid_request: resource required (RFC 8707)"));
  });

  it("records a resource of another server", async () => {
    const { response, audits } = await authorizeAudited({ resource: "https://other.test/mcp" });

    expectOAuthRedirectError(response, "invalid_target");
    assert.deepEqual(audits, rejected("invalid_target: resource does not match this server"));
  });

  it("records an unsupported scope by name", async () => {
    const { response, audits } = await authorizeAudited({ scope: "mcp admin" });

    expectOAuthRedirectError(response, "invalid_scope");
    assert.deepEqual(audits, rejected("invalid_scope: unsupported scope: admin"));
  });

  it("records an unsupported response type", async () => {
    const { response, audits } = await authorizeAudited({ responseType: "token" });

    expectOAuthRedirectError(response, "unsupported_response_type");
    assert.deepEqual(audits, rejected("unsupported_response_type: response_type must be code"));
  });

  it("records a missing PKCE method", async () => {
    const { response, audits } = await authorizeAudited({ challengeMethod: "plain" });

    expectOAuthRedirectError(response, "invalid_request");
    assert.deepEqual(audits, rejected("invalid_request: PKCE S256 code_challenge required"));
  });

  it("records a malformed PKCE challenge", async () => {
    const { response, audits } = await authorizeAudited({}, "short");

    expectOAuthRedirectError(response, "invalid_request");
    assert.deepEqual(
      audits,
      rejected(
        "invalid_request: code_challenge must be a base64url SHA-256 digest (43 characters)",
      ),
    );
  });

  it("keeps the line breaks of a scope out of the entry", async () => {
    const { audits } = await authorizeAudited({ scope: "x\nforged=1" });

    assert.deepEqual(audits, rejected("invalid_scope: unsupported scope: x forged=1"));
  });

  it("cuts a long scope in the entry and in the redirect", async () => {
    const { response, audits } = await authorizeAudited({ scope: "a".repeat(8000) });

    const cut = `unsupported scope: ${"a".repeat(200)}…`;
    const location = expectOAuthRedirectError(response, "invalid_scope");
    assert.equal(location.searchParams.get("error_description"), cut);
    assert.deepEqual(audits, rejected(`invalid_scope: ${cut}`));
  });

  it("records nothing for a request it accepts", async () => {
    const { response, audits } = await authorizeAudited({ scope: "mcp" });

    assert.equal(response.status, 200);
    assert.deepEqual(audits, []);
  });
});
