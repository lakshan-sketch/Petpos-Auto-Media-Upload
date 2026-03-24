import { readFile } from "fs/promises";
import { existsSync } from "fs";
import { VertexAI } from "@google-cloud/vertexai";
import { createLogger } from "../utils/logger.js";

const logger = createLogger("GeminiService");

/**
 * Vertex AI Gemini (e.g. gemini-2.5-flash) for multimodal image quality analysis.
 */
export class GeminiService {
  #config;
  #keyFilename;
  #vertexAI;
  #model;
  /** Full contents of `prompt/image-quality-assessment.md` (or `GEMINI_PROMPT_PATH`) — user message text */
  #assessmentPromptText;
  #logger;

  constructor({ config, keyFilename }) {
    this.#config = config;
    this.#keyFilename = keyFilename;
    this.#vertexAI = null;
    this.#model = null;
    this.#assessmentPromptText = null;
    this.#logger = logger;
  }

  async #ensureModel() {
    if (this.#model) return;

    const { projectId, location, model } = this.#config.vertex;
    if (!projectId) {
      throw new Error(
        "Vertex project id missing. Set VERTEX_PROJECT_ID or GCP_PROJECT_ID, or use a service account JSON with project_id."
      );
    }

    const promptPath = this.#config.vertex.promptPath;
    if (!existsSync(promptPath)) {
      throw new Error(`Gemini prompt file not found: ${promptPath}`);
    }
    this.#assessmentPromptText = await readFile(promptPath, "utf-8");

    this.#vertexAI = new VertexAI({
      project: projectId,
      location,
      googleAuthOptions: {
        keyFilename: this.#keyFilename,
      },
    });

    this.#model = this.#vertexAI.getGenerativeModel({ model });
    this.#logger.info(
      `Vertex Gemini model ready: ${model} (${location}), assessment prompt from ${promptPath}`
    );
  }

  /**
   * Run quality assessment on an image buffer.
   * @returns {{ parsed: object|null, rawText: string, parseError: string|null }}
   */
  async analyzeImageQuality(imageBuffer, fileName, mimeType) {
    await this.#ensureModel();

    const mime = mimeType || guessImageMimeType(fileName);
    const base64 = Buffer.from(imageBuffer).toString("base64");

    const request = {
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType: mime, data: base64 } },
            { text: this.#assessmentPromptText },
          ],
        },
      ],
    };

    this.#logger.info(`Vertex generateContent for file=${fileName} mime=${mime}`);
    const result = await this.#model.generateContent(request);
    const rawText = extractTextFromVertexResponse(result);

    const { parsed, parseError } = tryParseJsonFromModelText(rawText);
    return { parsed, rawText, parseError };
  }
}

function guessImageMimeType(fileName) {
  const ext = fileName.split(".").pop()?.toLowerCase() || "";
  const map = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    webp: "image/webp",
    bmp: "image/bmp",
    heic: "image/heic",
    heif: "image/heif",
  };
  return map[ext] || "image/jpeg";
}

function extractTextFromVertexResponse(result) {
  const candidates = result?.response?.candidates;
  if (!candidates?.length) {
    return "";
  }
  const parts = candidates[0]?.content?.parts;
  if (!parts?.length) {
    return "";
  }
  return parts.map((p) => p.text || "").join("");
}

/**
 * Strip markdown code fences and parse JSON; return structured result or error.
 */
export function tryParseJsonFromModelText(rawText) {
  if (!rawText || typeof rawText !== "string") {
    return { parsed: null, parseError: "empty_response" };
  }
  let t = rawText.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)```$/im.exec(t);
  if (fence) {
    t = fence[1].trim();
  }
  try {
    return { parsed: JSON.parse(t), parseError: null };
  } catch (e) {
    return { parsed: null, parseError: e.message || "json_parse_error" };
  }
}

export function extractWeightedOverallScore(parsed) {
  if (!parsed || typeof parsed !== "object") return null;
  const v = parsed.weighted_overall_score ?? parsed.weightedOverallScore;
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
