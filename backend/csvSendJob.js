const winston = require("winston");
const { loadConfig, INTEGRATION_ENDPOINT } = require("./configManager");
const {
  sendDailyCsvData,
  resendUnsentCsvs,
  CsvFileNotFoundError,
  CsvEndpointMissingError,
  CsvDirectoryMissingError,
} = require("./uploader");

const logger = winston.createLogger({
  level: "info",
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.printf(({ level, message, timestamp, ...meta }) => {
      const serializedMeta = Object.keys(meta).length
        ? ` ${JSON.stringify(meta)}`
        : "";
      return `${timestamp} [csv-job] ${level}: ${message}${serializedMeta}`;
    })
  ),
  transports: [new winston.transports.Console()],
});

let isJobRunning = false;


function resolveOptions(overrides = {}) {
  const config = loadConfig();

  const directory = overrides.directory ?? config.CSV_UPLOAD_DIR;
  const endpoint = overrides.endpoint ?? INTEGRATION_ENDPOINT;

  return {
    directory,
    endpoint,
    maxRetries: 3,
    retryDelayMs: 60 * 1000,
    timeoutMs: 120000,
  };
}

async function runCsvSendJob(overrides = {}) {
  if (isJobRunning) {
    logger.warn("CSV send job skipped because the previous run is still in progress");
    return;
  }

  const options = resolveOptions(overrides);
  if (!options.endpoint) {
    const error = new CsvEndpointMissingError();
    logger.error(error.message);
    return;
  }

  if (!options.directory) {
    const error = new CsvDirectoryMissingError();
    logger.error(error.message);
    return;
  }

  isJobRunning = true;
  try {
    // 4) Resend unsent files
    await resendUnsentCsvs(options.endpoint, options.timeoutMs);

    const result = await sendDailyCsvData(options);
    if (result) {
      const config = loadConfig();
      config.LAST_UPLOAD_TIME = new Date().toISOString();
      const { saveConfig } = require("./configManager");
      saveConfig(config);
    }
  } catch (error) {
    if (error instanceof CsvFileNotFoundError) {
      logger.warn("CSV file for data send not found", {
        directory: options.directory,
        day: error.referenceDate,
      });
    } else if (error instanceof CsvEndpointMissingError) {
      logger.error("CSV data send skipped because endpoint is missing in configuration");
    } else if (error instanceof CsvDirectoryMissingError) {
      logger.error("CSV data send skipped because directory is missing in configuration");
    } else {
      logger.error("CSV send job failed", {
        message: error.message,
      });
    }
  } finally {
    isJobRunning = false;
  }
}

module.exports = { runCsvSendJob };
