import { client, ready } from "@serenity-kit/opaque";
import { encodeBase64Url } from "./vault.ts";

// The pinned WASM wrapper exposes identity fields but no application context.
// The fixed server identity binds the exchange to this lab and profile.
export const identifiers = {
  client: "fictional",
  server: "life-security-v2-lab/opaque-ristretto255-argon2id-v1",
};
const keyStretching = "memory-constrained";

type Identifiers = { client: string; server: string };

export async function startRegistration(authentication: Uint8Array, identity: Identifiers = identifiers) {
  await ready;
  const { clientRegistrationState, registrationRequest } = client.startRegistration({
    password: encodeBase64Url(authentication),
  });
  return {
    registrationRequest,
    finish(registrationResponse: string) {
      const { registrationRecord } = client.finishRegistration({
        clientRegistrationState, registrationResponse, password: encodeBase64Url(authentication), identifiers: identity, keyStretching,
      });
      return registrationRecord;
    },
  };
}

export async function startLogin(authentication: Uint8Array, identity: Identifiers = identifiers) {
  await ready;
  const { clientLoginState, startLoginRequest } = client.startLogin({ password: encodeBase64Url(authentication) });
  return {
    startLoginRequest,
    finish(loginResponse: string) {
      const result = client.finishLogin({
        clientLoginState, loginResponse, password: encodeBase64Url(authentication), identifiers: identity, keyStretching,
      });
      if (!result) throw new Error("Authentication failed");
      return result.finishLoginRequest;
    },
  };
}
