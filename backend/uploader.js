const fs = require("fs");
const path = require("path");
const axios = require("axios");
const { parse } = require("csv-parse/sync");
const dayjs = require("dayjs");
const winston = require("winston");

const fsPromises = fs.promises;

const BACKUP_DIR = path.resolve(process.cwd(), "backup");
const STATE_FILE = path.join(BACKUP_DIR, "send-state.json");

async function ensureBackupDir() {
  try {
    await fsPromises.mkdir(BACKUP_DIR, { recursive: true });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
}

async function readState() {
  try {
    const content = await fsPromises.readFile(STATE_FILE, "utf-8");
    return JSON.parse(content);
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

async function writeState(state) {
  await fsPromises.writeFile(STATE_FILE, JSON.stringify(state, null, 2));
}

async function updateFileState(date, fileInfo) {
  const state = await readState();
  if (fileInfo === null) {
    delete state[date];
  } else {
    state[date] = {
      ...state[date],
      ...fileInfo,
      lastAttempt: new Date().toISOString(),
    };
  }
  await writeState(state);
}

const logger = winston.createLogger({
  level: "info",
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.printf(({ level, message, timestamp, ...meta }) => {
      const serializedMeta = Object.keys(meta).length
        ? ` ${JSON.stringify(meta)}`
        : "";
      return `${timestamp} [csv-sender] ${level}: ${message}${serializedMeta}`;
    })
  ),
  transports: [new winston.transports.Console()],
});

class CsvProcessingError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = "CsvProcessingError";
    if (options.cause) this.cause = options.cause;
    if (Error.captureStackTrace)
      Error.captureStackTrace(this, CsvProcessingError);
  }
}

class CsvFileNotFoundError extends CsvProcessingError {
  constructor(directory, referenceDate) {
    super("CSV file not found for the configured day");
    this.code = "CSV_FILE_NOT_FOUND";
    this.directory = directory;
    this.referenceDate = dayjs(referenceDate).format("YYYY-MM-DD");
  }
}

class CsvEndpointMissingError extends CsvProcessingError {
  constructor() {
    super("CSV endpoint is not configured");
    this.code = "CSV_ENDPOINT_MISSING";
  }
}

class CsvDirectoryMissingError extends CsvProcessingError {
  constructor() {
    super("CSV directory is not configured");
    this.code = "CSV_DIRECTORY_MISSING";
  }
}

function normalizeDirectory(directory) {
  if (!directory) return directory;
  return path.isAbsolute(directory)
    ? directory
    : path.resolve(process.cwd(), directory);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function findTodayCsvFile(directory, referenceDate = new Date()) {
  const resolvedDir = normalizeDirectory(directory);

  try {
    await fsPromises.access(resolvedDir, fs.constants.R_OK);
  } catch (error) {
    if (error && error.code === "ENOENT") {
      logger.warn("CSV directory does not exist", {
        directory: resolvedDir,
      });
      return null;
    }
    throw new CsvProcessingError("Unable to access CSV directory", {
      cause: error,
    });
  }

  let entries;
  try {
    entries = await fsPromises.readdir(resolvedDir, { withFileTypes: true });
  } catch (error) {
    throw new CsvProcessingError("Failed to read CSV directory", {
      cause: error,
    });
  }

  const targetDay = dayjs(referenceDate).format("YYYY-MM-DD");
  const candidates = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!entry.name.toLowerCase().endsWith(".csv")) continue;

    const fullPath = path.join(resolvedDir, entry.name);

    let stats;
    try {
      stats = await fsPromises.stat(fullPath);
    } catch (error) {
      logger.warn("Skipping CSV file with unreadable stats", {
        file: fullPath,
        error: error.message,
      });
      continue;
    }

    const modifiedDay = dayjs(stats.mtime).format("YYYY-MM-DD");
    const createdDay = dayjs(stats.birthtime).format("YYYY-MM-DD");

    if (modifiedDay === targetDay || createdDay === targetDay) {
      candidates.push({ fullPath, stats });
    }
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => b.stats.mtimeMs - a.stats.mtimeMs);
  return candidates[0].fullPath;
}

async function parseCsvFile(filePath) {
  const fileContent = await fsPromises.readFile(filePath, "utf-8");
  
  const records = parse(fileContent, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  });
  
  // Transform CSV records to the expected format
  const attendanceData = records.map((record) => ({
    personCode: record["Person ID"] || record["\tPerson ID"],
    firstName:
      record["First Name"] ||
      record["\tFirst Name"] ||
      record["First NameLast Name"] ||
      record["\tFirst NameLast Name"],
    lastName: record["Last Name"] || record["\tLast Name"],
    department: record["Department"] || record["\tDepartment"],
    cardNo: record["Card No."] || record["\tCard No."],
    attendanceDate: record["Access Date"] || record["\tAccess Date"],
    attendanceTime:
      record["Card Swiping Time"] || record["\tCard Swiping Time"],
    attendanceStatus:
      record["Attendance Status"] || record["\tAttendance Status"],
  }));

  return attendanceData;
}

async function sendJsonData(data, endpoint, timeoutMs) {
  const payload = {
    data,
  };

  const response = await axios.post(endpoint, payload, {
    headers: {
      "Content-Type": "application/json",
    },
    timeout: timeoutMs,
  });

  return response;
}

async function sendDailyCsvData(options) {
  const {
    directory,
    endpoint,
    maxRetries = 3,
    retryDelayMs = 60000,
    timeoutMs = 120000,
    referenceDate = new Date(),
  } = options;

  if (!endpoint) {
    const error = new CsvEndpointMissingError();
    logger.error(error.message);
    throw error;
  }

  if (!directory) {
    const error = new CsvDirectoryMissingError();
    logger.error(error.message);
    throw error;
  }

  const todayFile = await findTodayCsvFile(directory, referenceDate);

  if (!todayFile) {
    const error = new CsvFileNotFoundError(directory, referenceDate);
    logger.warn(error.message, {
      directory: normalizeDirectory(directory),
      day: error.referenceDate,
    });
    throw error;
  }

  // 1) Backup before sending
  await ensureBackupDir();
  const dateStr = dayjs(referenceDate).format("YYYY-MM-DD");
  const originalExt = path.extname(todayFile);
  const originalBase = path.basename(todayFile, originalExt);
  const backupFilename = `${originalBase}-${dateStr}${originalExt}`;
  const backupPath = path.join(BACKUP_DIR, backupFilename);

  try {
    await fsPromises.copyFile(todayFile, backupPath);
    logger.info("CSV file backed up", { from: todayFile, to: backupPath });
  } catch (error) {
    logger.error("Failed to backup CSV file", { error: error.message });
    throw new CsvProcessingError("Backup failed", { cause: error });
  }

  // 2) Track send status (Initial pending)
  await updateFileState(dateStr, {
    filePath: backupPath,
    status: "pending",
    attempts: 0,
  });

  // Parse the CSV file (from the original location, or should we use backup? 
  // Let's use the backup file to ensure consistency since it's "before sending")
  let parsedData;
  try {
    parsedData = await parseCsvFile(backupPath);
    logger.info("CSV file parsed from backup successfully", {
      file: backupPath,
      recordCount: parsedData.length,
    });
  } catch (error) {
    const parseError = new CsvProcessingError("Failed to parse CSV file", {
      cause: error,
    });
    parseError.code = "CSV_PARSE_FAILED";
    parseError.filePath = backupPath;
    logger.error("CSV parse failed", {
      file: backupPath,
      error: error.message,
    });
    throw parseError;
  }

  let attempt = 0;
  let lastError = null;

  while (attempt < maxRetries) {
    attempt += 1;

    // Update attempts in state
    await updateFileState(dateStr, {
      attempts: attempt,
    });

    try {
      const response = await sendJsonData(parsedData, endpoint, timeoutMs);
      logger.info("CSV data sent successfully as JSON", {
        file: backupPath,
        endpoint,
        status: response.status,
        recordCount: parsedData.length,
        attempt,
      });

      // 3) Update state: On successful send delete file and state
      try {
        await fsPromises.unlink(backupPath);
        await updateFileState(dateStr, null); // Delete state
        logger.info("Backup file and state removed after success", {
          file: backupPath,
        });
      } catch (cleanupError) {
        logger.warn("Failed to cleanup backup file/state after success", {
          error: cleanupError.message,
        });
      }

      return {
        filePath: backupPath,
        status: response.status,
        recordCount: parsedData.length,
        attempt,
      };
    } catch (error) {
      lastError = error;
      logger.error("CSV data send attempt failed", {
        file: backupPath,
        endpoint,
        attempt,
        error: error.message,
      });

      if (attempt >= maxRetries) {
        break;
      }

      await delay(retryDelayMs);
    }
  }

  // On failure after retries: Mark as "failed"
  await updateFileState(dateStr, {
    status: "failed",
  });

  const finalError = new CsvProcessingError(
    `Failed to send CSV data after ${maxRetries} attempts`,
    { cause: lastError }
  );
  finalError.code = "CSV_SEND_FAILED";
  finalError.filePath = todayFile;
  finalError.attempts = attempt;
  throw finalError;
}

async function resendUnsentCsvs(endpoint, timeoutMs = 120000) {
  if (!endpoint) {
    logger.error("Resend failed: endpoint is not configured");
    return;
  }

  const state = await readState();
  const entriesToRetry = Object.entries(state)
    .filter(([_, info]) => info.status === "pending" || info.status === "failed")
    .sort(([dateA], [dateB]) => dateA.localeCompare(dateB)); // Oldest first

  if (entriesToRetry.length === 0) {
    logger.info("No unsent CSVs to retry");
    return;
  }

  logger.info(`Found ${entriesToRetry.length} unsent/failed CSVs to retry`);

  for (const [dateStr, info] of entriesToRetry) {
    const { filePath } = info;

    try {
      // Check if file exists
      try {
        await fsPromises.access(filePath, fs.constants.R_OK);
      } catch (e) {
        logger.error(`Backup file missing for ${dateStr}, removing from state`, { 
          filePath,
          error: e.message 
        });
        await updateFileState(dateStr, null);
        continue;
      }

      const parsedData = await parseCsvFile(filePath);
      const response = await sendJsonData(parsedData, endpoint, timeoutMs);

      logger.info(`Resent ${dateStr} successfully`, {
        file: filePath,
        status: response.status,
      });

      // Cleanup on success
      await fsPromises.unlink(filePath);
      await updateFileState(dateStr, null);
    } catch (error) {
      logger.error(`Failed to resend ${dateStr}`, {
        file: filePath,
        error: error.message,
      });

      // Update state: status failed, increment attempts
      await updateFileState(dateStr, {
        status: "failed",
        attempts: (info.attempts || 0) + 1,
      });
    }
  }
}

module.exports = {
  sendDailyCsvData,
  findTodayCsvFile,
  parseCsvFile,
  resendUnsentCsvs,
  CsvProcessingError,
  CsvFileNotFoundError,
  CsvEndpointMissingError,
  CsvDirectoryMissingError,
};
