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
    updateJobStatus();
  }

  function updateJobStatus() {
    if (!configState) return;

    const $lastJobStatus = $id("lastJobStatus");
    const $jobStatus = $id("jobStatus");
    if (!$lastJobStatus || !$jobStatus) return;

    if (configState.LAST_UPLOAD_STATUS) {
      $lastJobStatus.removeAttribute("hidden");
      const time = configState.LAST_UPLOAD_TIME ? new Date(configState.LAST_UPLOAD_TIME).toLocaleString() : "Unknown time";
      $jobStatus.textContent = `[${time}] ${configState.LAST_UPLOAD_MESSAGE || ""}`;
      
      $lastJobStatus.classList.remove("success", "error");
      $lastJobStatus.classList.add(configState.LAST_UPLOAD_STATUS);
    } else {
      $lastJobStatus.setAttribute("hidden", "");
    }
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
    
    if (window.jobAPI) {
      window.jobAPI.onStatusUpdate((latestConfig) => {
        configState = latestConfig;
        updateHomeStatus();
        updateJobStatus();
      });
    }

    setInterval(refreshSystemStatus, 30000); // refresh every 30s
  });
})();
