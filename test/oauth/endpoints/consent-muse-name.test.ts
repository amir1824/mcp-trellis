import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeClient } from "../../../src/oauth/endpoints/consent/client-identity.js";

const CLIENT_ID = "https://clients.example/client.json";
const CALLBACK = "https://clients.example/cb";

const shownName = (clientName: string): string | undefined =>
  describeClient({
    clientId: CLIENT_ID,
    redirectUri: CALLBACK,
    cimdDoc: { client_id: CLIENT_ID, client_name: clientName, redirect_uris: [CALLBACK] },
  }).clientName;

describe("a client name that claims to be Meta Muse", () => {
  it("hides Muse alone", () => {
    assert.equal(shownName("Muse"), undefined);
  });

  it("hides Muse AI", () => {
    assert.equal(shownName("Muse AI"), undefined);
  });

  it("hides Meta Muse with words around it", () => {
    assert.equal(shownName("Official Meta Muse app"), undefined);
  });

  it("hides Muse by Meta", () => {
    assert.equal(shownName("Muse by Meta"), undefined);
  });

  it("hides Muse spelled with a digit", () => {
    assert.equal(shownName("Mus3"), undefined);
  });

  it("shows Museum", () => {
    assert.equal(shownName("Museum Guide"), "Museum Guide");
  });

  it("shows Amuse", () => {
    assert.equal(shownName("Amuse"), "Amuse");
  });

  it("shows Metabase", () => {
    assert.equal(shownName("Metabase"), "Metabase");
  });
});
