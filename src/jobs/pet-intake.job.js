import { createLogger } from "../utils/logger.js";
import { extractPetIdsFromFolders, extractPetId } from "../utils/pet-id.extractor.js";

const INCOMING_FOLDER_NAME = "incoming";
const NOT_FOUND_FOLDER_NAME = "pet-not-found";

function classifyMime(mimeType) {
  if (!mimeType) return "other";
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  return "other";
}

export class PetIntakeJob {
  #driveService;
  #petposService;
  #dbService;
  #config;
  #logger;

  constructor({ driveService, petposService, dbService, config }) {
    this.#driveService = driveService;
    this.#petposService = petposService;
    this.#dbService = dbService;
    this.#config = config;
    this.#logger = createLogger("PetIntakeJob");
  }

  async execute(patternOverride) {
    const rootFolderId = this.#config.google.driveFolderId;
    const pattern = patternOverride || this.#config.petIdPattern;
    this.#logger.info("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    this.#logger.info("  Pet Intake Job Started");
    this.#logger.info("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    this.#logger.info(`  Root Drive folder : ${rootFolderId}`);
    this.#logger.info(`  Pet ID pattern    : /${pattern}/`);
    this.#logger.info(`  Pattern override  : ${patternOverride || "none (using default)"}`);

    // ─── Step 1: List subfolders ──────────────────────────────────────────────
    this.#logger.info("─── Step 1: Listing subfolders from Drive ───");
    const allSubfolders = await this.#driveService.listSubfolders(rootFolderId);
    this.#logger.info(`  Total subfolders found     : ${allSubfolders.length}`);
    
    const subfolders = allSubfolders.filter(
      (f) => f.name !== INCOMING_FOLDER_NAME && f.name !== NOT_FOUND_FOLDER_NAME
    );
    const skippedSystemFolders = allSubfolders.length - subfolders.length;
    this.#logger.info(`  Skipped system folders     : ${skippedSystemFolders} (incoming / pet-not-found)`);
    this.#logger.info(`  Processable subfolders     : ${subfolders.length}`);
    subfolders.forEach((f, i) => {
      this.#logger.info(`    [${i + 1}] "${f.name}" (id: ${f.id})`);
    });

    // ─── Step 2: Extract pet IDs ──────────────────────────────────────────────
    this.#logger.info("─── Step 2: Extracting pet IDs from folder names ───");
    const extraction = extractPetIdsFromFolders(subfolders, pattern);
    this.#logger.info(`  Matched   : ${extraction.matched} folders`);
    this.#logger.info(`  Unmatched : ${extraction.unmatched} folders`);
    this.#logger.info(`  Pet IDs   : [${extraction.petIds.join(", ") || "none"}]`);
    extraction.details.forEach((d, i) => {
      const status = d.matched ? `✓ petId="${d.petId}"` : `✗ no match`;
      this.#logger.info(`    [${i + 1}] "${d.folderName}" → ${status}`);
    });

    // ─── Step 3: Ensure destination folders exist ─────────────────────────────
    this.#logger.info("─── Step 3: Ensuring destination folders exist in Drive ───");
    this.#logger.info(`  Checking/creating "/${INCOMING_FOLDER_NAME}" and "/${NOT_FOUND_FOLDER_NAME}" ...`);

    const [incomingFolder, notFoundFolder] = await Promise.all([
      this.#driveService.ensureFolder(rootFolderId, INCOMING_FOLDER_NAME),
      this.#driveService.ensureFolder(rootFolderId, NOT_FOUND_FOLDER_NAME),
    ]);

    this.#logger.info(`  /${INCOMING_FOLDER_NAME}  → id: ${incomingFolder.id}`);
    this.#logger.info(`  /${NOT_FOUND_FOLDER_NAME} → id: ${notFoundFolder.id}`);

    // ─── Step 4: Process each folder ─────────────────────────────────────────
    this.#logger.info("─── Step 4: Processing each folder ───");
    this.#logger.info(`  Total to process: ${extraction.details.length}`);

    const results = [];
    for (const [index, folder] of extraction.details.entries()) {
      this.#logger.info(`  ── [${index + 1}/${extraction.details.length}] "${folder.folderName}" ──`);
      const result = await this.#processFolder(folder, incomingFolder.id, notFoundFolder.id);
      results.push(result);
    }

    // ─── Summary ──────────────────────────────────────────────────────────────
    const movedToIncoming = results.filter((r) => r.destination === INCOMING_FOLDER_NAME).length;
    const movedToNotFound = results.filter((r) => r.destination === NOT_FOUND_FOLDER_NAME).length;
    const errored        = results.filter((r) => r.error).length;
    const skipped        = results.filter((r) => !r.matched).length;

    const summary = {
      rootFolderId,
      totalSubfolders: subfolders.length,
      matchedPetIds: extraction.matched,
      unmatchedFolders: extraction.unmatched,
      movedToIncoming,
      movedToNotFound,
      errors: errored,
      results,
    };

    this.#logger.info("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    this.#logger.info("  Pet Intake Job Complete — Summary");
    this.#logger.info("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    this.#logger.info(`  Subfolders scanned   : ${subfolders.length}`);
    this.#logger.info(`  Pet IDs matched      : ${extraction.matched}`);
    this.#logger.info(`  Skipped (no match)   : ${skipped}`);
    this.#logger.info(`  Moved → /incoming    : ${movedToIncoming}`);
    this.#logger.info(`  Moved → /pet-not-found : ${movedToNotFound}`);
    this.#logger.info(`  Errors               : ${errored}`);
    this.#logger.info("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");

    return summary;
  }

  async #processFolder(folder, incomingFolderId, notFoundFolderId) {
    const { petId, folderId, folderName, matched } = folder;

    if (!matched) {
      this.#logger.warn(`    ⚠ Skipping — no pet ID found in folder name`);
      return { folderName, folderId, petId: null, matched: false, destination: null };
    }

    this.#logger.info(`    Pet ID     : ${petId}`);
    this.#logger.info(`    Folder ID  : ${folderId}`);
    this.#logger.info(`    Calling Petpos API to verify pet ID...`);

    try {
      const petResponse = await this.#petposService.findPetById(petId);

      // petAvailable=false → pet record EXISTS; petAvailable=true → not registered
      const petNotExists = petResponse.petAvailable === true;

      this.#logger.info(`    Petpos raw response: petAvailable = ${petResponse.petAvailable}`);
      this.#logger.info(`    Pet record ${petExists ? "EXISTS ✓" : "NOT FOUND ✗"} in Petpos`);

      if (petNotExists) {
      // this.#logger.info(`    ✓ Pet FOUND → moving to /${INCOMING_FOLDER_NAME}`);
      // await this.#driveService.moveFolder(folderId, incomingFolderId);
      // this.#logger.info(`    ✓ Move complete`);

      //// Scan media files and save to DB
      // const mediaSummary = await this.#scanFolderMedia(folderId, folderName, petId);

      // return {
      //   folderName,
      //   folderId,
      //   petId,
      //   petExists: true,
      //   destination: INCOMING_FOLDER_NAME,
      //   destinationFolderId: incomingFolderId,
      //   mediaSaved: mediaSummary,
      // };
      // } else {
        this.#logger.warn(`    ✗ Pet NOT FOUND → moving to /${NOT_FOUND_FOLDER_NAME}`);
        await this.#driveService.moveFolder(folderId, notFoundFolderId);
        this.#logger.warn(`    ✗ Move complete`);
        return {
          folderName,
          folderId,
          petId,
          petExists: false,
          destination: NOT_FOUND_FOLDER_NAME,
          destinationFolderId: notFoundFolderId,
        };
      }
      //
    } catch (err) {
      this.#logger.info(`    ✓ Pet FOUND → moving to /${INCOMING_FOLDER_NAME}`);
      await this.#driveService.moveFolder(folderId, incomingFolderId);
      this.#logger.info(`    ✓ Move complete`);

      const collection = await this.#dbService.findOrCreatePetMediaCollection(
        petId,
        `Intake from folder "${folderName}"`
      );
      this.#logger.info(`    Collection id=${collection.id} (status=${collection.status})`);

      const mediaSummary = await this.#scanFolderMedia(folderId, folderName, petId, collection.id);

      return {
        folderName,
        folderId,
        petId,
        petExists: true,
        destination: INCOMING_FOLDER_NAME,
        destinationFolderId: incomingFolderId,
        petMediaCollectionId: collection.id,
        mediaSaved: mediaSummary,
      };
    }
  }

  /**
   * After a folder is moved to /incoming, list its media files (images & videos)
   * and upsert each one into the drive_media_assets table.
   */
  async #scanFolderMedia(folderId, folderName, petId, collectionId = null) {
    this.#logger.info(`    ─── Scanning media in "${folderName}" ───`);

    const files = await this.#driveService.listFiles(folderId);
    const mediaFiles = files.filter((f) => {
      const t = classifyMime(f.mimeType);
      return t === "image" || t === "video";
    });

    this.#logger.info(`    Total files: ${files.length}, Media files: ${mediaFiles.length}`);

    const summary = { images: 0, videos: 0, upserted: 0, errors: 0 };

    for (const file of mediaFiles) {
      const mediaType = classifyMime(file.mimeType);
      const drivePath = `/incoming/${folderName}/${file.name}`;

      const record = {
        folder_name: folderName,
        folder_id: folderId,
        pet_id: petId,
        file_id: file.id,
        file_name: file.name,
        media_type: mediaType,
        mime_type: file.mimeType ?? null,
        drive_path: drivePath,
        file_size: file.size ? Number(file.size) : null,
        gemini_response: null,
        ranking: null,
        pet_media_collection_id: collectionId,
      };
      console.log('=====record=========', record);
      try {
        await this.#dbService.upsertMediaAsset(record);
        summary.upserted += 1;
        this.#logger.info(`      Saved: ${file.name} [${mediaType}]`);
      } catch (err) {
        summary.errors += 1;
        this.#logger.error(`      Failed to save ${file.name}: ${err.message}`);
      }

      if (mediaType === "image") summary.images += 1;
      else if (mediaType === "video") summary.videos += 1;
    }

    this.#logger.info(`    Media scan done: ${summary.upserted} upserted, ${summary.errors} errors`);
    return summary;
  }
}
