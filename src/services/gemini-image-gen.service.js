import { readFile } from "fs/promises";
import { existsSync } from "fs";
import { GoogleGenAI, Modality } from "@google/genai";
import { createLogger } from "../utils/logger.js";

const logger = createLogger("GeminiImageGenService");

/**
 * Vertex AI Gemini image model (e.g. gemini-2.5-flash-image / Nano Banana) via @google/genai.
 * Uses the same service account key and project as quality-check Gemini.
 */
export class GeminiImageGenService {
  #config;
  #keyFilename;
  #client;
  #promptText;
  #logger;

  constructor({ config, keyFilename }) {
    this.#config = config;
    this.#keyFilename = keyFilename;
    this.#client = null;
    this.#promptText = null;
    this.#logger = logger;
  }

  async #ensureClient() {
    if (this.#client && this.#promptText != null) return;

    const { projectId, imageGenModel, imageGenLocation, imageGeneratePromptPath } =
      this.#config.vertex;
    if (!projectId) {
      throw new Error(
        "Vertex project id missing. Set VERTEX_PROJECT_ID or GCP_PROJECT_ID, or use a service account JSON with project_id."
      );
    }
    if (!existsSync(imageGeneratePromptPath)) {
      throw new Error(`Image generation prompt file not found: ${imageGeneratePromptPath}`);
    }
    this.#promptText = await readFile(imageGeneratePromptPath, "utf-8");

    this.#client = new GoogleGenAI({
      vertexai: true,
      project: projectId,
      location: imageGenLocation,
      googleAuthOptions: {
        keyFilename: this.#keyFilename,
      },
      apiVersion: "v1",
    });

    this.#logger.info(
      `Vertex image generation client ready: model=${imageGenModel} location=${imageGenLocation}, prompt=${imageGeneratePromptPath}`
    );
  }

  /**
   * Generate one variation from a reference image (multimodal in, image out).
   * @returns {{ buffer: Buffer, mimeType: string } | null}
   */
  async generateVariation(imageBuffer, mimeType, { variationIndex, totalVariations }) {
    await this.#ensureClient();
    const model = this.#config.vertex.imageGenModel;
    const mime = mimeType || "image/jpeg";
    const base64 = Buffer.from(imageBuffer).toString("base64");

    const variationNote =
      `\n\nExecution note: Produce exactly one output image for this turn. ` +
      `This is variation ${variationIndex} of ${totalVariations}. ` +
      `Make this variation meaningfully different in composition or background while following all rules above.`;

    const contents = [
      {
        role: "user",
        parts: [
          { inlineData: { mimeType: mime, data: base64 } },
          { text: this.#promptText + variationNote },
        ],
      },
    ];

    this.#logger.info(
      `Vertex generateContent (image): variation ${variationIndex}/${totalVariations}`
    );

    const response = await this.#client.models.generateContent({
      model,
      contents,
      config: {
        responseModalities: [Modality.TEXT, Modality.IMAGE],
      },
    });

    return extractFirstImageFromResponse(response);
  }

  /**
   * Send multiple reference images in a single request to the model.
   * @param {{ buffer: Buffer, mimeType: string }[]} images
   * @param {{ variationIndex: number, totalVariations: number }} meta
   * @returns {{ buffer: Buffer, mimeType: string } | null}
   */
  async generateFromMultipleImages(images, { variationIndex, totalVariations }) {
    await this.#ensureClient();
    const model = this.#config.vertex.imageGenModel;

    const imageParts = images.map((img) => ({
      inlineData: {
        mimeType: img.mimeType || "image/jpeg",
        data: Buffer.from(img.buffer).toString("base64"),
      },
    }));

    const variationNote =
      `\n\nExecution note: You are receiving ${images.length} reference image(s) of the same puppy. ` +
      `Use ALL of them as references to understand the subject's appearance from multiple angles. ` +
      `Produce exactly one output image for this turn. ` +
      `This is variation ${variationIndex} of ${totalVariations}. ` +
      `Make this variation meaningfully different in composition or background while following all rules above.`;

    const contents = [
      {
        role: "user",
        parts: [...imageParts, { text: this.#promptText + variationNote }],
      },
    ];

    this.#logger.info(
      `Vertex generateContent (multi-image): ${images.length} source(s), variation ${variationIndex}/${totalVariations}`
    );

    const response = await this.#client.models.generateContent({
      model,
      contents,
      config: {
        responseModalities: [Modality.TEXT, Modality.IMAGE],
      },
    });

    return extractFirstImageFromResponse(response);
  }
}

/** @param {object} response — generateContent response from @google/genai */
function extractFirstImageFromResponse(response) {
  const parts = response?.candidates?.[0]?.content?.parts ?? [];
  for (const part of parts) {
    const d = part.inlineData;
    if (d?.data) {
      return {
        buffer: Buffer.from(d.data, "base64"),
        mimeType: d.mimeType || "image/png",
      };
    }
  }
  return null;
}

export function extensionForMime(mimeType) {
  const m = (mimeType || "").toLowerCase();
  if (m.includes("png")) return ".png";
  if (m.includes("webp")) return ".webp";
  if (m.includes("jpeg") || m.includes("jpg")) return ".jpg";
  return ".bin";
}
