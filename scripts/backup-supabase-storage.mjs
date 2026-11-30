
import { createClient } from "@supabase/supabase-js";
import fs from "node:fs/promises";
import path from "node:path";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

// Both buckets will be backed up.
const BUCKETS = [
  "stl-files-private",
  "stl-images-public",
];

if (
  !SUPABASE_URL ||
  !SERVICE_KEY ||
  SUPABASE_URL.includes("placeholder") ||
  SERVICE_KEY.includes("placeholder")
) {
  throw new Error("Valid Supabase credentials are required.");
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});

async function backupBucket(BUCKET) {
  const BACKUP_DIR = path.resolve("storage-backups", BUCKET);

  let downloaded = 0;
  let skipped = 0;
  let failed = 0;
  let totalBytes = 0;

  async function backupFolder(folder = "") {
    let offset = 0;
    const limit = 100;

    while (true) {
      const { data, error } = await supabase.storage
        .from(BUCKET)
        .list(folder, {
          limit,
          offset,
          sortBy: {
            column: "name",
            order: "asc",
          },
        });

      if (error) {
        throw error;
      }

      if (!data || data.length === 0) {
        break;
      }

      for (const item of data) {
        const relativePath = folder
          ? `${folder}/${item.name}`
          : item.name;

        // Recursively process folders.
        if (item.id === null) {
          await backupFolder(relativePath);
          continue;
        }

        try {
          const destination = path.join(
            BACKUP_DIR,
            ...relativePath.split("/")
          );

          await fs.mkdir(path.dirname(destination), {
            recursive: true,
          });

          // Skip existing files when their size matches
          // the size reported by Supabase.
          const remoteSize = Number(item.metadata?.size);

          if (Number.isFinite(remoteSize) && remoteSize >= 0) {
            try {
              const localStat = await fs.stat(destination);

              if (
                localStat.isFile() &&
                localStat.size === remoteSize
              ) {
                skipped++;
                console.log(`SKIPPED (already backed up): ${relativePath}`);
                continue;
              }
            } catch (error) {
              if (error.code !== "ENOENT") {
                throw error;
              }
            }
          }

          // Download file from Supabase.
          const { data: file, error: downloadError } =
            await supabase.storage
              .from(BUCKET)
              .download(relativePath);

          if (downloadError) {
            throw downloadError;
          }

          const buffer = Buffer.from(
            await file.arrayBuffer()
          );

          await fs.writeFile(destination, buffer);

          downloaded++;
          totalBytes += buffer.length;

          console.log(`DOWNLOADED: ${relativePath}`);
        } catch (error) {
          failed++;
          console.error(
            `FAILED: ${relativePath}`,
            error.message
          );
        }
      }

      if (data.length < limit) {
        break;
      }

      offset += limit;
    }
  }

  await fs.mkdir(BACKUP_DIR, {
    recursive: true,
  });

  console.log("\n========================================");
  console.log(`Starting backup: ${BUCKET}`);
  console.log(`Destination: ${BACKUP_DIR}`);
  console.log("========================================\n");

  await backupFolder();

  console.log(`\n========== ${BUCKET} SUMMARY ==========`);
  console.log(`Downloaded files: ${downloaded}`);
  console.log(`Skipped files: ${skipped}`);
  console.log(`Failed files: ${failed}`);
  console.log(
    `Downloaded size: ${(totalBytes / 1024 / 1024).toFixed(2)} MB`
  );
  console.log("========================================\n");

  return failed;
}

async function main() {
  let totalFailed = 0;

  console.log("SUPABASE STORAGE BACKUP STARTED");

  for (const bucket of BUCKETS) {
    try {
      totalFailed += await backupBucket(bucket);
    } catch (error) {
      totalFailed++;
      console.error(
        `BUCKET BACKUP ERROR (${bucket}):`,
        error.message
      );
    }
  }

  console.log("\n========================================");
  console.log("FINAL BACKUP SUMMARY");
  console.log(`Buckets processed: ${BUCKETS.length}`);
  console.log(`Total failures: ${totalFailed}`);
  console.log("========================================");

  if (totalFailed > 0) {
    process.exitCode = 1;
  } else {
    console.log("All bucket backups completed without errors.");
  }
}

main().catch((error) => {
  console.error("BACKUP ERROR:", error.message);
  process.exitCode = 1;
});
