import { timingSafeEqual } from "node:crypto";
import { OAuth2Client, type TokenPayload } from "google-auth-library";

export type GoogleTokenVerifier = (idToken: string, audience: string) => Promise<TokenPayload | undefined>;
export class GoogleUnavailable extends Error {}

const google = new OAuth2Client();
const verifyGoogleToken: GoogleTokenVerifier = async (idToken, audience) => {
  try {
    return (await google.verifyIdToken({ idToken, audience })).getPayload();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Failed to retrieve verification certificates:")) {
      throw new GoogleUnavailable();
    }
    throw error;
  }
};

export class GoogleOwnerProof {
  private readonly audience: string;
  private readonly verifyToken: GoogleTokenVerifier;

  constructor(audience: string, verifyToken: GoogleTokenVerifier = verifyGoogleToken) {
    if (!audience) throw new Error("Google audience is required");
    this.audience = audience;
    this.verifyToken = verifyToken;
  }

  async prove(idToken: string, expectedNonce: string, now: number) {
    const claims = await this.verifyToken(idToken, this.audience);
    const supplied = claims?.nonce;
    if (!claims || claims.aud !== this.audience
        || !["accounts.google.com", "https://accounts.google.com"].includes(claims.iss)
        || !Number.isSafeInteger(claims.exp) || claims.exp * 1000 <= now
        || !claims.sub || claims.sub.length > 255 || typeof supplied !== "string"
        || Buffer.byteLength(supplied) !== Buffer.byteLength(expectedNonce)
        || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expectedNonce))) {
      throw new Error("Invalid Google identity proof");
    }
    return { subject: claims.sub, verifiedEmail: claims.email_verified === true ? claims.email : undefined };
  }
}
