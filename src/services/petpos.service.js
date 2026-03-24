import { createLogger } from "../utils/logger.js";

export class PetposService {
  #cognitoService;
  #baseUrl;
  #logger;

  constructor({ cognitoService, config }) {
    this.#cognitoService = cognitoService;
    this.#baseUrl = config.petpos.baseUrl;
    this.#logger = createLogger("PetposService");

    if (!this.#baseUrl) {
      this.#logger.warn("PETPOS_API_BASE_URL not set — Petpos calls will fail.");
    }
  }

  async #authenticatedFetch(path, options = {}) {
    const accessToken = await this.#cognitoService.getAccessToken();

    const url = `${this.#baseUrl}${path}`;

    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: accessToken,
      petshopid: 29,
      ...options.headers,
    };

    this.#logger.info(`Petpos request: ${options.method || "GET"} ${url}`);

    const response = await fetch(url, { ...options, headers });

    if (!response.ok) {
      const errorBody = await response.text();
      this.#logger.error(`Petpos API error: ${options.method || "GET"} ${path}`, {
        status: response.status,
        statusText: response.statusText,
        body: errorBody,
      });
      throw new Error(`Petpos API error (${response.status}): ${errorBody}`);
    }

    return response.json();
  }

  async findPetById(petId) {
    this.#logger.info(`Checking pet availability: ${petId}`);

    const data = await this.#authenticatedFetch("/core/medicalrecord/findPetById", {
      method: "POST",
      body: JSON.stringify({ pet_id: petId }),
    });

    this.#logger.info(`=====Pet lookup result for====== ${petId}:`, {
      petAvailable: data.petAvailable,
    });

    return data;
  }

  // async checkConnectivity(petId = "TEST-00") {
  //   const accessToken = await this.#cognitoService.getAccessToken();
  //   const url = `${this.#baseUrl}/core/medicalrecord/findPetById`;

  //   const headers = {
  //     "Content-Type": "application/json",
  //     Accept: "application/json",
  //     Authorization: accessToken,
  //   };

  //   this.#logger.info(`Connectivity check → POST ${url}`);

  //   const start = Date.now();
  //   const response = await fetch(url, {
  //     method: "POST",
  //     headers,
  //     body: JSON.stringify({ pet_id: petId }),
  //   });
  //   const latencyMs = Date.now() - start;

  //   const body = await response.text();

  //   let parsedBody;
  //   try {
  //     parsedBody = JSON.parse(body);
  //   } catch {
  //     parsedBody = body;
  //   }

  //   return {
  //     url,
  //     statusCode: response.status,
  //     statusText: response.statusText,
  //     latencyMs,
  //     authHeaderSent: `${accessToken.substring(0, 30)}...`,
  //     responseBody: parsedBody,
  //     reachable: true,
  //     authenticated: response.status !== 401 && response.status !== 403,
  //   };
  // }

  async uploadImage(_imageBuffer, _metadata) {
    this.#logger.warn("PetposService.uploadImage is not yet implemented (Phase 2).");
    return { status: "not_implemented" };
  }

  async uploadVideo(_videoBuffer, _metadata) {
    this.#logger.warn("PetposService.uploadVideo is not yet implemented (Phase 2).");
    return { status: "not_implemented" };
  }
}
