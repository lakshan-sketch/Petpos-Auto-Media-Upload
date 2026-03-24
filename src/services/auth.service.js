import { google } from "googleapis";
import { readFile } from "fs/promises";
import { createLogger } from "../utils/logger.js";

export class AuthService {
  #keyFilePath;
  #authClient;
  #logger;

  constructor(keyFilePath) {
    this.#keyFilePath = keyFilePath;
    this.#authClient = null;
    this.#logger = createLogger("AuthService");
  }

  async authenticate(scopes) {
    if (this.#authClient) return this.#authClient;

    this.#logger.info("Authenticating with Google service account...");

    const keyFileContent = await readFile(this.#keyFilePath, "utf-8");
    const credentials = JSON.parse(keyFileContent);

    this.#authClient = new google.auth.GoogleAuth({
      credentials,
      scopes,
    });

    this.#logger.info("Authentication successful.");
    return this.#authClient;
  }

  async getDriveAuth() {
    return this.authenticate(["https://www.googleapis.com/auth/drive"]);
  }

  async getGeminiAuth() {
    return this.authenticate([
      "https://www.googleapis.com/auth/generative-language",
    ]);
  }
}
