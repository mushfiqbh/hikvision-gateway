// renderer.js — simplified handles UI for CSV uploader settings

(function () {
  let configState = null;

  function $id(id) {
    return document.getElementById(id);
  }

  function showMessage(text, isError = false) {
    const msg = $id("message");
    const row = $id("messageRow");
    if (!msg) return;
    msg.textContent = text;
    msg.style.color = isError ? "#b91c1c" : "var(--accent)";
    if (row) row.removeAttribute("hidden");
    clearTimeout(showMessage._t);
    showMessage._t = setTimeout(() => {
      msg.textContent = "";
      if (row) row.setAttribute("hidden", "");
    }, 4000);
  }

  function updateHomeStatus() {
    if (!configState) return;

    const lastUploadEl = $id("statusLastUpload");
    if (lastUploadEl) {
      if (configState.LAST_UPLOAD_TIME) {
        try {
          lastUploadEl.textContent = new Date(
            configState.LAST_UPLOAD_TIME
          ).toLocaleString();
        } catch (e) {
          lastUploadEl.textContent = configState.LAST_UPLOAD_TIME;
        }
      } else {
        lastUploadEl.textContent = "Never";
      }
    }
  }

  async function refreshSystemStatus() {
    if (!window.statuscheckAPI) return;
    try {
      const results = await window.statuscheckAPI.check();
      const setStatus = (id, info) => {
        const el = $id(id);
        if (!el) return;
        el.textContent = info.message;
        el.style.color = info.ok ? "green" : "red";
      };

      setStatus("statusEndpoint", results.endpoint);
      setStatus("statusCsv", results.csv);
    } catch (error) {
      console.error("Status check failed", error);
    }
  }

  function applyConfigToUI() {
    if (!configState) return;

    const $CSVDir = $id("csvDirectory");
    if ($CSVDir) $CSVDir.value = configState.CSV_UPLOAD_DIR || "";

    updateHomeStatus();
  }

  async function loadConfig() {
    try {
      configState = await window.configAPI.get();
      applyConfigToUI();
      refreshSystemStatus();
    } catch (error) {
      console.error("Failed to load configuration", error);
      showMessage("Failed to load settings", true);
    }
  }

  function gatherConfigFromForm() {
    const next = { ...(configState || {}) };
    
    const $CSVDir = $id("csvDirectory");
    if ($CSVDir) next.CSV_UPLOAD_DIR = $CSVDir.value.trim();

    // Cleaning up settings no longer in use
    delete next.SCHEDULE_MODE;
    delete next.CRON_SCHEDULE;
    delete next.DAILY_RUN_TIMES;

    return next;
  }

  function validateConfig(config) {
    if (!config.CSV_UPLOAD_DIR) {
      return { ok: false, message: "CSV directory is required" };
    }
    return { ok: true };
  }

  async function handleSave(event) {
    if (event) event.preventDefault();
    const saveButtons = Array.from(
      document.querySelectorAll('[data-action="save"]')
    );
    saveButtons.forEach((btn) => {
      btn.disabled = true;
    });

    const updatedConfig = gatherConfigFromForm();
    const validation = validateConfig(updatedConfig);
    if (!validation.ok) {
      showMessage(validation.message, true);
      saveButtons.forEach((btn) => {
        btn.disabled = false;
      });
      return;
    }

    try {
      const saved = await window.configAPI.save(updatedConfig);
      configState = saved;
      applyConfigToUI();
      showMessage("Settings saved successfully");
    } catch (error) {
      console.error("Failed to save configuration", error);
      showMessage("Failed to save settings", true);
    } finally {
      saveButtons.forEach((btn) => {
        btn.disabled = false;
      });
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    // Check for updates wiring
    const checkBtn = $id("checkUpdates");
    const homeMsg = $id("homeMessage");
    let unsubscribeUpdates = null;

    if (window.updateAPI && typeof window.updateAPI.onEvent === "function") {
      unsubscribeUpdates = window.updateAPI.onEvent((data) => {
        if (!homeMsg) return;
        switch (data && data.status) {
          case "available":
            homeMsg.textContent = "Update available — downloading...";
            break;
          case "downloaded":
            homeMsg.textContent = `Update downloaded: ${data.version || ""}`;
            break;
          case "not-available":
            homeMsg.textContent = "No update available";
            break;
          case "error":
            homeMsg.textContent = `Update error: ${data.message || data}`;
            break;
          default:
            homeMsg.textContent = "";
        }
      });
    }

    if (checkBtn) {
      checkBtn.addEventListener("click", async (event) => {
        event.preventDefault();
        if (
          !window.updateAPI ||
          typeof window.updateAPI.checkForUpdates !== "function"
        ) {
          if (homeMsg) homeMsg.textContent = "Update API not available";
          return;
        }
        checkBtn.disabled = true;
        if (homeMsg) homeMsg.textContent = "Checking for updates...";
        try {
          const response = await window.updateAPI.checkForUpdates();
          if (!response || !response.ok) {
            homeMsg.textContent = `Check failed: ${
              response && response.error ? response.error : "unknown"
            }`;
          } else {
            const info = response.info || {};
            if (info.updateInfo && info.updateInfo.version)
              homeMsg.textContent = `Checked — ${info.updateInfo.version}`;
            else homeMsg.textContent = "Check completed";
          }
        } catch (error) {
          console.error("checkUpdates failed", error);
          if (homeMsg)
            homeMsg.textContent = `Check failed: ${
              error && error.message ? error.message : error
            }`;
        } finally {
          checkBtn.disabled = false;
        }
      });
    }

    // Save button wiring
    document.querySelectorAll('[data-action="save"]').forEach((btn) => {
      btn.addEventListener("click", handleSave);
    });

    // CSV Directory Browse
    const csvDirectoryBrowse = $id("csvDirectoryBrowse");
    if (csvDirectoryBrowse && window.dialogAPI) {
      csvDirectoryBrowse.addEventListener("click", async () => {
        try {
          const result = await window.dialogAPI.selectDirectory(
            $id("csvDirectory").value || ""
          );
          if (
            result &&
            result.canceled === false &&
            Array.isArray(result.filePaths)
          ) {
            const selected = result.filePaths[0];
            if (selected) {
              $id("csvDirectory").value = selected;
            }
          }
        } catch (error) {
          console.error("Directory selection failed", error);
          showMessage("Failed to select directory", true);
        }
      });
    }

    loadConfig();
    setInterval(refreshSystemStatus, 30000); // refresh every 30s

    window.addEventListener("beforeunload", () => {
      if (typeof unsubscribeUpdates === "function") unsubscribeUpdates();
    });
  });
})();
