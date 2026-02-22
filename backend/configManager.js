const fs = require("fs");
const path = require("path");
let app = null;
try {
  ({ app } = require("electron"));
} catch (err) {
  app = null;
}

const CONFIG_DIR =
  app && typeof app.getPath === "function"
    ? app.getPath("userData")
    : path.join(process.cwd(), "user-data");
const CONFIG_PATH = path.join(CONFIG_DIR, "config.json");

const INTEGRATION_ENDPOINT = "https://cloud.barnomala.com/api/attendance/receive";

const defaultConfig = {
  CSV_UPLOAD_DIR: "C:/Program Files/HikCentral/VSM Servers/SYS",
  LAST_UPLOAD_TIME: null,
  LAST_UPLOAD_STATUS: null,
  LAST_UPLOAD_MESSAGE: null,
};

function loadConfig() {
  try {
    if (!fs.existsSync(CONFIG_PATH)) {
      saveConfig(defaultConfig);
      return { ...defaultConfig, INTEGRATION_ENDPOINT };
    }
    const data = fs.readFileSync(CONFIG_PATH, "utf-8");
    const parsed = JSON.parse(data);
    return { ...defaultConfig, ...parsed, INTEGRATION_ENDPOINT };
  } catch (error) {
    console.error("Failed to load config:", error);
    return { ...defaultConfig, INTEGRATION_ENDPOINT };
  }
}

function saveConfig(newConfig) {
  try {
    // Ensure directory exists before writing (useful when running outside Electron)
    try {
      fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
    } catch (e) {
      // ignore mkdir errors and let write fail if necessary
    }
    // Only save persistent fields, ignore fixed constants
    const { CSV_UPLOAD_DIR, LAST_UPLOAD_TIME, LAST_UPLOAD_STATUS, LAST_UPLOAD_MESSAGE } = newConfig;
    const sanitized = { CSV_UPLOAD_DIR, LAST_UPLOAD_TIME, LAST_UPLOAD_STATUS, LAST_UPLOAD_MESSAGE };
    
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(sanitized, null, 2), "utf-8");
  } catch (error) {
    console.error("Failed to save config:", error);
  }
}

module.exports = {
  loadConfig,
  saveConfig,
  CONFIG_PATH,
  INTEGRATION_ENDPOINT,
};
