import { createHmac } from "crypto";
import {
  CognitoIdentityProviderClient,
  InitiateAuthCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { createLogger } from "../utils/logger.js";

const TOKEN_EXPIRY_BUFFER_MS = 60 * 1000;

export class CognitoService {
  #client;
  #config;
  #logger;
  #idToken;
  #accessToken;
  #refreshToken;
  #expiresAt;

  constructor(config) {
    this.#config = config.cognito;
    this.#logger = createLogger("CognitoService");
    this.#client = new CognitoIdentityProviderClient({
      region: this.#config.region,
    });
    this.#idToken = null;
    this.#accessToken = null;
    this.#refreshToken = null;
    this.#expiresAt = 0;
  }

  async getAccessToken() {
    await this.#ensureAuthenticated();
    return this.#accessToken;
  }

  async getIdToken() {
    await this.#ensureAuthenticated();
    return this.#idToken;
  }

  async #ensureAuthenticated() {
    if (this.#accessToken && Date.now() < this.#expiresAt) {
      this.#logger.debug("Using cached Cognito tokens.");
      return;
    }

    if (this.#refreshToken) {
      await this.#refresh();
      return;
    }

    await this.#authenticate();
  }

  async #authenticate() {
    const { clientId, clientSecret, username, password } = this.#config;

    if (!clientId || !username || !password) {
      throw new Error(
        "Cognito configuration incomplete. Set COGNITO_CLIENT_ID, COGNITO_USERNAME, and COGNITO_PASSWORD in .env"
      );
    }

    this.#logger.info(`Authenticating user "${username}" with Cognito...`);

    const authParams = {
      USERNAME: username,
      PASSWORD: password,
    };

    if (clientSecret) {
      authParams.SECRET_HASH = this.#computeSecretHash(username);
    }

    const command = new InitiateAuthCommand({
      AuthFlow: "USER_PASSWORD_AUTH",
      ClientId: clientId,
      AuthParameters: authParams,
    });

    const response = await this.#client.send(command);
    this.#handleAuthResult(response.AuthenticationResult);
  }

  async #refresh() {
    const { clientId, clientSecret, username } = this.#config;

    this.#logger.info("Refreshing Cognito token...");

    const authParams = {
      REFRESH_TOKEN: this.#refreshToken,
    };

    if (clientSecret) {
      authParams.SECRET_HASH = this.#computeSecretHash(username);
    }

    try {
      const command = new InitiateAuthCommand({
        AuthFlow: "REFRESH_TOKEN_AUTH",
        ClientId: clientId,
        AuthParameters: authParams,
      });

      const response = await this.#client.send(command);
      this.#handleAuthResult(response.AuthenticationResult);
      this.#logger.info("Token refreshed successfully.");
    } catch (err) {
      this.#logger.warn("Token refresh failed, re-authenticating...", {
        error: err.message,
      });
      this.#refreshToken = null;
      await this.#authenticate();
    }
  }

  #handleAuthResult(result) {
    this.#idToken = result.IdToken;
    this.#accessToken = result.AccessToken;
    if (result.RefreshToken) {
      this.#refreshToken = result.RefreshToken;
    }
    this.#expiresAt = Date.now() + result.ExpiresIn * 1000 - TOKEN_EXPIRY_BUFFER_MS;

    const tokenPreview = this.#idToken
      ? `${this.#idToken.substring(0, 20)}...${this.#idToken.slice(-10)}`
      : "EMPTY";

    this.#logger.info("Cognito authentication successful.", {
      expiresIn: `${result.ExpiresIn}s`,
      tokenType: result.TokenType,
      tokenPreview,
      hasRefreshToken: !!this.#refreshToken,
    });
  }

  async diagnose() {
    const result = {
      region: this.#config.region,
      clientId: this.#config.clientId
        ? `${this.#config.clientId.substring(0, 6)}...`
        : "NOT SET",
      username: this.#config.username || "NOT SET",
      hasPassword: !!this.#config.password,
      hasClientSecret: !!this.#config.clientSecret,
    };

    try {
      const accessToken = await this.getAccessToken();
      const idToken = await this.getIdToken();
      result.authenticated = true;

      const decodeJwt = (token) => {
        const payload = JSON.parse(
          Buffer.from(token.split(".")[1], "base64").toString()
        );
        return {
          sub: payload.sub,
          email: payload.email,
          username: payload["cognito:username"] || payload.username,
          token_use: payload.token_use,
          scope: payload.scope,
          iss: payload.iss,
          aud: payload.aud,
          client_id: payload.client_id,
          exp: payload.exp,
          expHuman: new Date(payload.exp * 1000).toISOString(),
        };
      };

      result.accessToken = {
        preview: `${accessToken.substring(0, 30)}...`,
        length: accessToken.length,
        claims: decodeJwt(accessToken),
      };
      result.idToken = {
        preview: `${idToken.substring(0, 30)}...`,
        length: idToken.length,
        claims: decodeJwt(idToken),
      };
    } catch (err) {
      result.authenticated = false;
      result.error = err.message;
    }

    return result;
  }

  #computeSecretHash(username) {
    const { clientId, clientSecret } = this.#config;
    return createHmac("sha256", clientSecret)
      .update(username + clientId)
      .digest("base64");
  }
}
