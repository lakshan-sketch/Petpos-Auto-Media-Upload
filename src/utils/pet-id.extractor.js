import { createLogger } from "./logger.js";

const logger = createLogger("PetIdExtractor");

const DEFAULT_PATTERN = "\\d+-[A-Z]{2}";

export function extractPetId(folderName, pattern = DEFAULT_PATTERN) {
  const regex = new RegExp(`(${pattern})`, "i");
  const match = folderName.match(regex);

  if (!match) {
    logger.warn(`No pet ID found in folder: "${folderName}" using pattern: /${pattern}/`);
    return null;
  }

  logger.debug(`Extracted pet ID "${match[1]}" from folder: "${folderName}"`);
  return match[1].toUpperCase();
}

export function extractPetIdsFromFolders(folders, pattern = DEFAULT_PATTERN) {
  logger.info(
    `Extracting pet IDs from ${folders.length} folders using pattern: /${pattern}/`
  );

  const results = folders.map((folder) => {
    const petId = extractPetId(folder.name, pattern);
    return {
      folderId: folder.id,
      folderName: folder.name,
      petId,
      matched: petId !== null,
    };
  });

  const matched = results.filter((r) => r.matched);
  const unmatched = results.filter((r) => !r.matched);
  const petIds = matched.map((r) => r.petId);

  logger.info(
    `Extraction complete: ${matched.length} matched, ${unmatched.length} unmatched out of ${folders.length} folders.`
  );

  if (unmatched.length > 0) {
    logger.warn("Unmatched folders:", {
      folders: unmatched.map((r) => r.folderName),
    });
  }

  return { petIds, details: results, matched: matched.length, unmatched: unmatched.length };
}
