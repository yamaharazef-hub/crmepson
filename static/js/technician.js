(() => {
  const $ = selector => document.querySelector(selector);
  const form = $("#service-form");
  const photoInput = $("#photo-input");
  const photoFiles = [];
  let printerRecords = [];
  let photoObjectUrls = [];

  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));

  async function api(url, options = {}) {
    const response = await fetch(url, options);
    let body = {};
    try { body = await response.json(); } catch (_) { body = {}; }
    if (!response.ok) throw new Error(body.error || "The report could not be saved. Please try again.");
    return body;
  }

  function showToast(message) {
    const toast = $("#tech-toast");
    toast.textContent = message;
    toast.classList.add("show");
    window.clearTimeout(showToast.timer);
    showToast.timer = window.setTimeout(() => toast.classList.remove("show"), 4500);
  }

  function localDate() {
    const now = new Date();
    const offset = now.getTimezoneOffset() * 60000;
    return new Date(now.getTime() - offset).toISOString().slice(0, 10);
  }

  function setDefaultDate() {
    $("#visit-date").value = localDate();
  }

  function selectedCompany() {
    return $("#company-select").selectedOptions[0]?.textContent || "Not selected";
  }

  function selectedDepartment() {
    return $("#department-select").selectedOptions[0]?.textContent || "Not selected";
  }

  function updatePrinterCard(printer = null) {
    const card = $("#device-confirmation");
    const copy = $(".device-copy", card);
    const badge = $(".verified-badge", card);
    const asideVerified = $(".aside-verified");
    const modelText = $("#aside-device-model");
    const serialText = $("#aside-device-serial");
    const company = $("#company-select").value ? selectedCompany() : "Not selected";
    const department = $("#department-select").value ? selectedDepartment() : "Not selected";
    $("#aside-company").textContent = company;
    $("#aside-department").textContent = department;
    badge.hidden = !printer;
    asideVerified.hidden = !printer;
    if (!printer) {
      card.classList.remove("has-device");
      copy.innerHTML = '<span class="device-empty-title">Your selected device will appear here</span><span class="device-empty-sub">The serial number is matched from the leader\'s Excel asset register.</span>';
      modelText.textContent = "No device selected";
      serialText.textContent = "Choose a company and department to view registered printers.";
      $("#aside-location").textContent = "—";
      return;
    }
    card.classList.add("has-device");
    copy.innerHTML = `<span class="device-model">${escapeHTML(printer.model)}</span><span class="device-serial">Serial number · ${escapeHTML(printer.serial_number)}</span>`;
    modelText.textContent = printer.model;
    serialText.textContent = `S/N ${printer.serial_number}`;
    $("#aside-location").textContent = printer.location || "Not specified";
  }

  async function loadCompanies() {
    const select = $("#company-select");
    select.innerHTML = '<option value="">Loading client list…</option>';
    try {
      const companies = await api("/api/companies");
      select.innerHTML = '<option value="">Select a company</option>' + companies.map(company => `<option value="${escapeHTML(company.company_id)}">${escapeHTML(company.company_name)}</option>`).join("");
      if (!companies.length) {
        select.innerHTML = '<option value="">No clients registered yet</option>';
        showToast("No clients are registered yet. Ask the service leader to add a client and its printers.");
      }
    } catch (error) {
      select.innerHTML = '<option value="">Could not load client list</option>';
      showToast(error.message);
    }
  }

  function resetDepartmentAndPrinter() {
    const departmentSelect = $("#department-select");
    const printerSelect = $("#printer-select");
    departmentSelect.disabled = true;
    departmentSelect.innerHTML = '<option value="">Select a company first</option>';
    printerSelect.disabled = true;
    printerSelect.innerHTML = '<option value="">Select a department first</option>';
    printerRecords = [];
    updatePrinterCard(null);
  }

  async function loadDepartments(companyId) {
    resetDepartmentAndPrinter();
    if (!companyId) return;
    const select = $("#department-select");
    select.innerHTML = '<option value="">Loading departments…</option>';
    try {
      const departments = await api(`/api/departments?company_id=${encodeURIComponent(companyId)}`);
      if (!departments.length) {
        select.innerHTML = '<option value="">No departments registered</option>';
        showToast("This client has no departments yet. Ask the service leader to add one.");
        return;
      }
      select.innerHTML = '<option value="">Select a department</option>' + departments.map(department => `<option value="${escapeHTML(department.department_id)}">${escapeHTML(department.department_name)}</option>`).join("");
      select.disabled = false;
    } catch (error) {
      select.innerHTML = '<option value="">Could not load departments</option>';
      showToast(error.message);
    }
  }

  async function loadPrinters(companyId, departmentId) {
    const select = $("#printer-select");
    select.disabled = true;
    select.innerHTML = '<option value="">Loading registered printers…</option>';
    printerRecords = [];
    updatePrinterCard(null);
    try {
      const printers = await api(`/api/printers?company_id=${encodeURIComponent(companyId)}&department_id=${encodeURIComponent(departmentId)}`);
      printerRecords = printers;
      if (!printers.length) {
        select.innerHTML = '<option value="">No printers in this department</option>';
        showToast("There are no Epson printers registered in this department yet.");
        return;
      }
      select.innerHTML = '<option value="">Select a registered printer</option>' + printers.map(printer => `<option value="${escapeHTML(printer.printer_id)}">${escapeHTML(printer.model)} · ${escapeHTML(printer.serial_number)}</option>`).join("");
      select.disabled = false;
      updatePrinterCard(null);
    } catch (error) {
      select.innerHTML = '<option value="">Could not load printers</option>';
      showToast(error.message);
    }
  }

  function selectedOutcome() {
    return $("input[name='status']:checked")?.value || "completed";
  }

  function updateFollowup() {
    const block = $("#followup-field");
    const input = $("textarea[name='follow_up']");
    const isFollowup = selectedOutcome() === "follow_up";
    block.hidden = !isFollowup;
    input.required = isFollowup;
    if (!isFollowup) input.value = "";
  }

  function updateOutcomeCards() {
    document.querySelectorAll(".outcome-option").forEach(card => {
      const input = $("input[type=radio]", card);
      card.classList.toggle("selected", input.checked);
    });
    updateFollowup();
  }

  function updatePmChecklist() {
    const section = $("#pm-checklist-section");
    const isPreventive = $("select[name='service_type']").value === "Preventive";
    const checkboxes = [...document.querySelectorAll("#pm-checklist input[name='pm_checklist']")];
    section.hidden = !isPreventive;
    checkboxes.forEach(checkbox => {
      checkbox.disabled = !isPreventive;
      checkbox.closest(".pm-check-row").classList.toggle("is-checked", checkbox.checked);
    });
    const completed = checkboxes.filter(checkbox => checkbox.checked).length;
    $("#pm-progress").textContent = `${completed} / ${checkboxes.length} done`;
    $("#pm-select-all").textContent = completed === checkboxes.length ? "Clear checks" : "Mark all done";
  }

  function updateFileInput() {
    try {
      const transfer = new DataTransfer();
      photoFiles.forEach(file => transfer.items.add(file));
      photoInput.files = transfer.files;
    } catch (_) {
      // The original input still works if DataTransfer assignment isn't supported.
    }
  }

  function renderPhotoPreviews() {
    const container = $("#photo-previews");
    photoObjectUrls.forEach(url => URL.revokeObjectURL(url));
    photoObjectUrls = [];
    container.innerHTML = "";
    photoFiles.forEach((file, index) => {
      const preview = document.createElement("div");
      preview.className = "photo-preview";
      const image = document.createElement("img");
      image.alt = `Site photo ${index + 1}`;
      image.src = URL.createObjectURL(file);
      photoObjectUrls.push(image.src);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.setAttribute("aria-label", `Remove photo ${index + 1}`);
      remove.textContent = "×";
      remove.addEventListener("click", () => {
        photoFiles.splice(index, 1);
        updateFileInput();
        renderPhotoPreviews();
      });
      preview.append(image, remove);
      container.append(preview);
    });
    $("#photo-count").textContent = `${photoFiles.length} / 8`;
  }

  function addSelectedPhotos(files) {
    const accepted = [];
    for (const file of files) {
      const extension = file.name.split(".").pop().toLowerCase();
      if (!["jpg", "jpeg", "png", "webp"].includes(extension)) {
        showToast("Only JPG, PNG or WEBP photos can be attached.");
        continue;
      }
      if (photoFiles.some(existing => existing.name === file.name && existing.size === file.size && existing.lastModified === file.lastModified)) continue;
      accepted.push(file);
    }
    const space = Math.max(0, 8 - photoFiles.length);
    if (accepted.length > space) showToast("A report can include up to 8 site photos.");
    const newFiles = accepted.slice(0, space);
    const totalBytes = [...photoFiles, ...newFiles].reduce((sum, file) => sum + file.size, 0);
    if (totalBytes > 15 * 1024 * 1024) {
      showToast("Keep all attached photos under 15 MB total.");
      return;
    }
    photoFiles.push(...newFiles);
    updateFileInput();
    renderPhotoPreviews();
  }

  function resetPhotos() {
    photoFiles.length = 0;
    photoInput.value = "";
    renderPhotoPreviews();
  }

  function setSubmitError(message = "") {
    const error = $("#submit-error");
    error.textContent = message;
    error.classList.toggle("show", Boolean(message));
    if (message) error.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function showSuccess(report) {
    $("#success-report-id").textContent = report.report_id;
    $("#success-company").textContent = report.company_name;
    $("#success-printer").textContent = report.printer_model;
    $("#success-serial").textContent = report.serial_number;
    $("#form-view").hidden = true;
    $("#success-view").hidden = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function newReport() {
    const name = $("#technician-name").value || localStorage.getItem("epson-technician-name") || "";
    form.reset();
    $("#technician-name").value = name;
    setDefaultDate();
    resetDepartmentAndPrinter();
    resetPhotos();
    updateOutcomeCards();
    updatePmChecklist();
    setSubmitError("");
    $("#success-view").hidden = true;
    $("#form-view").hidden = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function bindEvents() {
    $("#company-select").addEventListener("change", event => loadDepartments(event.target.value));
    $("#department-select").addEventListener("change", event => {
      updatePrinterCard(null);
      if (event.target.value) loadPrinters($("#company-select").value, event.target.value);
      else {
        $("#printer-select").disabled = true;
        $("#printer-select").innerHTML = '<option value="">Select a department first</option>';
      }
    });
    $("#printer-select").addEventListener("change", event => {
      const printer = printerRecords.find(item => item.printer_id === event.target.value);
      updatePrinterCard(printer || null);
    });
    document.querySelectorAll("input[name='status']").forEach(input => input.addEventListener("change", updateOutcomeCards));
    $("select[name='service_type']").addEventListener("change", updatePmChecklist);
    document.querySelectorAll("#pm-checklist input[name='pm_checklist']").forEach(input => input.addEventListener("change", updatePmChecklist));
    $("#pm-select-all").addEventListener("click", () => {
      const checkboxes = [...document.querySelectorAll("#pm-checklist input[name='pm_checklist']")];
      const shouldCheck = checkboxes.some(checkbox => !checkbox.checked);
      checkboxes.forEach(checkbox => { checkbox.checked = shouldCheck; });
      updatePmChecklist();
    });
    $("#technician-name").addEventListener("change", event => localStorage.setItem("epson-technician-name", event.target.value.trim()));
    $("#choose-photos").addEventListener("click", () => photoInput.click());
    photoInput.addEventListener("change", event => {
      addSelectedPhotos([...event.target.files]);
      event.target.value = "";
    });
    $("#new-report-button").addEventListener("click", newReport);
    form.addEventListener("reset", () => window.setTimeout(() => {
      resetDepartmentAndPrinter();
      resetPhotos();
      updateOutcomeCards();
      updatePmChecklist();
      setDefaultDate();
      setSubmitError("");
    }, 0));
    form.addEventListener("submit", async event => {
      event.preventDefault();
      setSubmitError("");
      if (!form.reportValidity()) return;
      if (!$("#printer-select").value) {
        setSubmitError("Choose a printer from the registered asset list. Serial numbers cannot be entered manually.");
        $("#printer-select").focus();
        return;
      }
      if (selectedOutcome() === "follow_up" && !$("textarea[name='follow_up']").value.trim()) {
        setSubmitError("Add the next action before submitting a report that needs follow-up.");
        $("textarea[name='follow_up']").focus();
        return;
      }
      if ($("select[name='service_type']").value === "Preventive" && !document.querySelector("#pm-checklist input[name='pm_checklist']:checked")) {
        setSubmitError("Complete at least one preventive maintenance checklist item before submitting.");
        $("#pm-checklist-section").scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      const button = $(".submit-report", form);
      const original = button.innerHTML;
      button.disabled = true;
      button.innerHTML = '<span>Submitting report…</span><span class="submit-spinner"></span>';
      try {
        localStorage.setItem("epson-technician-name", $("#technician-name").value.trim());
        const body = new FormData(form);
        body.delete("photos");
        photoFiles.forEach(file => body.append("photos", file, file.name));
        const result = await api("/api/reports", { method: "POST", body });
        showSuccess(result.report);
      } catch (error) {
        setSubmitError(error.message);
      } finally {
        button.disabled = false;
        button.innerHTML = original;
      }
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    const savedName = localStorage.getItem("epson-technician-name");
    if (savedName) $("#technician-name").value = savedName;
    setDefaultDate();
    updateOutcomeCards();
    updatePmChecklist();
    bindEvents();
    loadCompanies();
  });
})();
