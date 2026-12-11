(() => {
  const state = { summary: {}, activity: [], companies: [], departments: [], printers: [], reports: [] };
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const printerIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="8" width="16" height="10" rx="2"/><path d="M7 8V4h10v4M8 14h8M8 18v2h8v-2"/></svg>';
  const alertIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 9 17H3L12 3Z"/><path d="M12 9v5M12 17h.01"/></svg>';
  const pmChecklistLabels = {
    exterior_clean: "Clean exterior and control panel",
    paper_path: "Inspect paper path and remove debris",
    feed_rollers: "Check feed rollers, trays and paper guides",
    consumables: "Check ink, toner and maintenance box levels",
    print_quality: "Run a print-quality or nozzle-check test",
    function_test: "Test duplex, scan or copy functions",
    connectivity: "Confirm connection and check for error messages",
    meter_recorded: "Record page meter and any parts used",
  };

  function formatDate(value, options = { day: "numeric", month: "short", year: "numeric" }) {
    if (!value) return "—";
    const date = new Date(`${String(value).slice(0, 10)}T12:00:00`);
    return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat("en-MY", options).format(date);
  }

  async function api(url, options = {}) {
    const response = await fetch(url, options);
    let body = {};
    try { body = await response.json(); } catch (_) { body = {}; }
    if (!response.ok) throw new Error(body.error || "Something went wrong. Please try again.");
    return body;
  }

  function showToast(message, isError = false) {
    const stack = $("#toast-stack");
    const item = document.createElement("div");
    item.className = `toast${isError ? " error" : ""}`;
    item.textContent = message;
    stack.append(item);
    window.setTimeout(() => item.remove(), 3900);
  }

  function statusBadge(status) {
    const isFollowUp = status === "follow_up";
    return `<span class="status-pill ${isFollowUp ? "status-follow_up" : "status-completed"}">${isFollowUp ? "Follow-up needed" : "Completed"}</span>`;
  }

  function visitLabel(report) {
    return report.service_type ? `<span class="service-chip">${escapeHTML(report.service_type)}</span>` : "—";
  }

  function reportRow(report, full = false) {
    const clientMeta = report.department_name || report.company_location || "Service visit";
    const deviceLabel = report.printer_model || "Epson printer";
    const serial = report.serial_number ? `S/N ${report.serial_number}` : "Registered device";
    return `<tr data-report-id="${escapeHTML(report.report_id)}" tabindex="0" aria-label="Open report ${escapeHTML(report.report_id)}">
      <td><div class="report-id"><span class="table-primary">${escapeHTML(report.report_id)}</span>${report.photo_count ? '<span class="attachment-dot" title="Includes site photos"></span>' : ""}</div><span class="table-secondary">${escapeHTML(report.company_name)} · ${escapeHTML(clientMeta)}</span></td>
      <td><div class="device-cell"><span class="printer-mini">${printerIcon}</span><span><span class="table-primary">${escapeHTML(deviceLabel)}</span><span class="table-secondary">${escapeHTML(serial)}</span></span></div></td>
      ${full ? `<td>${visitLabel(report)}</td>` : ""}
      <td><span class="table-primary">${escapeHTML(report.technician_name || "—")}</span><span class="table-secondary">Field technician</span></td>
      <td><span class="table-primary">${escapeHTML(formatDate(report.visit_date))}</span></td>
      <td>${statusBadge(report.status)}</td>
      <td><span class="table-arrow">›</span></td>
    </tr>`;
  }

  function renderSummary() {
    const summary = state.summary;
    $$('[data-metric="printer_count"]').forEach(node => node.textContent = summary.printer_count ?? 0);
    $$('[data-metric="active_printer_count"]').forEach(node => node.textContent = summary.active_printer_count ?? 0);
    $$('[data-metric="reports_this_month"]').forEach(node => node.textContent = summary.reports_this_month ?? 0);
    $$('[data-metric="follow_up_count"]').forEach(node => node.textContent = summary.follow_up_count ?? 0);
    $$('[data-metric="completion_rate"]').forEach(node => node.textContent = summary.completion_rate ?? 0);
    const followupNote = $("[data-metric='follow_up_note']");
    if (followupNote) followupNote.textContent = summary.follow_up_count ? "Action required on open visits" : "No open follow-ups";
    $("#nav-report-count").textContent = summary.report_count ?? 0;
    $("#total-reports").textContent = state.reports.length;
    $("#current-date").textContent = new Intl.DateTimeFormat("en-MY", { weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date()).toUpperCase();
  }

  function renderActivity() {
    const chart = $("#activity-chart");
    const items = state.activity || [];
    if (!items.some(item => item.total)) {
      chart.innerHTML = '<div class="chart-empty">Service visits will appear here as reports are submitted.</div>';
      return;
    }
    const maximum = Math.max(1, ...items.map(item => item.total));
    chart.innerHTML = items.map(item => {
      const totalHeight = item.total ? Math.max(11, Math.round((item.total / maximum) * 102)) : 0;
      const followHeight = item.total ? Math.round((item.follow_up / item.total) * totalHeight) : 0;
      const completedHeight = Math.max(0, totalHeight - followHeight);
      return `<div class="chart-column" title="${escapeHTML(item.month)}: ${item.total} visits, ${item.completed} completed, ${item.follow_up} follow-up">
        <div class="chart-bar-area"><span class="chart-count">${item.total || ""}</span><div class="chart-stack" style="height:${totalHeight}px"><span class="chart-segment chart-followup" style="height:${followHeight}px"></span><span class="chart-segment chart-completed" style="height:${completedHeight}px"></span></div></div>
        <span class="chart-label">${escapeHTML(item.month)}</span>
      </div>`;
    }).join("");
  }

  function renderFollowups() {
    const container = $("#followup-list");
    const followups = state.reports.filter(report => report.status === "follow_up").slice(0, 3);
    if (!followups.length) {
      container.innerHTML = '<div class="empty-state small-empty">All caught up. There are no open follow-ups.</div>';
      return;
    }
    container.innerHTML = followups.map(report => `<article class="followup-item" data-report-id="${escapeHTML(report.report_id)}" tabindex="0">
      <span class="followup-icon">${alertIcon}</span><span class="followup-copy"><strong>${escapeHTML(report.company_name)} · ${escapeHTML(report.printer_model)}</strong><p>${escapeHTML(report.follow_up || report.issue_summary)}</p><span class="followup-meta">${escapeHTML(report.report_id)} <i class="dot-sep"></i> ${escapeHTML(formatDate(report.visit_date, { day: "numeric", month: "short" }))}</span></span><span class="followup-arrow">›</span>
    </article>`).join("");
  }

  function renderRecent() {
    const rows = state.reports.slice(0, 5);
    $("#recent-report-rows").innerHTML = rows.length ? rows.map(report => reportRow(report, false)).join("") : '<tr><td colspan="6" class="table-loading">No service reports yet. New technician submissions will appear here.</td></tr>';
  }

  function renderReportTable() {
    const query = $("#report-search").value.trim().toLowerCase();
    const companyId = $("#company-filter").value;
    const status = $("#status-filter").value;
    const filtered = state.reports.filter(report => {
      const matchesCompany = !companyId || report.company_id === companyId;
      const matchesStatus = !status || report.status === status;
      const haystack = [report.report_id, report.company_name, report.department_name, report.printer_model, report.serial_number, report.technician_name, report.issue_summary].join(" ").toLowerCase();
      return matchesCompany && matchesStatus && (!query || haystack.includes(query));
    });
    $("#report-results-count").textContent = `${filtered.length} ${filtered.length === 1 ? "report" : "reports"}`;
    $("#all-report-rows").innerHTML = filtered.length ? filtered.map(report => reportRow(report, true)).join("") : '<tr><td colspan="7" class="table-loading">No reports match these filters.</td></tr>';
  }

  function fillCompanyOptions() {
    const sorted = [...state.companies].sort((a, b) => a.company_name.localeCompare(b.company_name));
    const reportFilter = $("#company-filter");
    const selectedFilter = reportFilter.value;
    reportFilter.innerHTML = '<option value="">All clients</option>' + sorted.map(company => `<option value="${escapeHTML(company.company_id)}">${escapeHTML(company.company_name)}</option>`).join("");
    reportFilter.value = selectedFilter;
    const modalSelects = $$("#department-form select[name='company_id'], #printer-form select[name='company_id']");
    modalSelects.forEach(select => {
      const selected = select.value;
      select.innerHTML = '<option value="">Select a client</option>' + sorted.map(company => `<option value="${escapeHTML(company.company_id)}">${escapeHTML(company.company_name)}</option>`).join("");
      if (sorted.some(company => company.company_id === selected)) select.value = selected;
    });
  }

  function renderClientDepartments() {
    const container = $("#client-department-list");
    const sortedCompanies = [...state.companies].sort((a, b) => a.company_name.localeCompare(b.company_name));
    if (!sortedCompanies.length) {
      container.innerHTML = '<div class="client-departments-empty">Add a client to start organizing departments.</div>';
      return;
    }
    container.innerHTML = sortedCompanies.map(company => {
      const departments = state.departments.filter(item => item.company_id === company.company_id)
        .sort((a, b) => a.department_name.localeCompare(b.department_name));
      const departmentMarkup = departments.length
        ? departments.map(department => `<span class="department-chip"><span></span>${escapeHTML(department.department_name)}</span>`).join("")
        : '<span class="no-departments">No departments yet</span>';
      return `<article class="client-department-row"><div class="client-department-main"><span class="client-avatar">${escapeHTML(company.company_name.split(/\s+/).slice(0, 2).map(word => word[0] || "").join("").toUpperCase())}</span><span class="client-department-info"><strong>${escapeHTML(company.company_name)}</strong><small>${escapeHTML(company.location || "Location not set")} · ${departments.length} ${departments.length === 1 ? "department" : "departments"}</small></span></div><div class="department-chip-list">${departmentMarkup}</div><button class="client-add-department" type="button" data-add-department-company-id="${escapeHTML(company.company_id)}"><span>+</span> Add department</button></article>`;
    }).join("");
  }

  function renderRegistry() {
    const stats = $("#registry-stats");
    const active = state.printers.filter(printer => String(printer.status).toLowerCase() === "active").length;
    stats.innerHTML = `<div class="registry-stat"><span class="registry-stat-icon">${printerIcon}</span><span class="registry-stat-copy"><small>REGISTERED PRINTERS</small><strong>${state.printers.length}</strong></span></div><div class="registry-stat"><span class="registry-stat-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 21V5l8-3 8 3v16M8 9h1M15 9h1M8 13h1M15 13h1M10 21v-4h4v4"/></svg></span><span class="registry-stat-copy"><small>CLIENTS</small><strong>${state.companies.length}</strong></span></div><div class="registry-stat"><span class="registry-stat-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/></svg></span><span class="registry-stat-copy"><small>ACTIVE DEVICES</small><strong>${active}</strong></span></div>`;
    const query = $("#registry-search").value.trim().toLowerCase();
    const companyMap = new Map(state.companies.map(item => [item.company_id, item]));
    const departmentMap = new Map(state.departments.map(item => [item.department_id, item]));
    const printers = state.printers.filter(printer => {
      const company = companyMap.get(printer.company_id) || {};
      const department = departmentMap.get(printer.department_id) || {};
      return [printer.model, printer.serial_number, printer.location, company.company_name, department.department_name].join(" ").toLowerCase().includes(query);
    });
    $("#printer-rows").innerHTML = printers.length ? printers.map(printer => {
      const company = companyMap.get(printer.company_id) || {};
      const department = departmentMap.get(printer.department_id) || {};
      const activeClass = String(printer.status).toLowerCase() === "active" ? "status-completed" : "status-follow_up";
      return `<tr><td><div class="device-cell"><span class="printer-mini">${printerIcon}</span><span><span class="table-primary">${escapeHTML(printer.model)}</span><span class="table-secondary">Epson printer</span></span></div></td><td><span class="table-primary">${escapeHTML(printer.serial_number)}</span><span class="table-secondary">Registered ${escapeHTML(formatDate(printer.registered_at, { day: "numeric", month: "short", year: "numeric" }))}</span></td><td><span class="table-primary">${escapeHTML(company.company_name || "Unknown client")}</span><span class="table-secondary">${escapeHTML(department.department_name || "No department")}</span></td><td><span class="table-primary">${escapeHTML(printer.location || "—")}</span></td><td><span class="status-pill ${activeClass}">${escapeHTML(printer.status || "Active")}</span></td></tr>`;
    }).join("") : '<tr><td colspan="5" class="table-loading">No printers match this search.</td></tr>';
  }

  function renderAll() {
    renderSummary();
    renderActivity();
    renderFollowups();
    renderRecent();
    fillCompanyOptions();
    renderClientDepartments();
    renderReportTable();
    renderRegistry();
  }

  function setView(viewName) {
    const title = { overview: "Overview", reports: "Service reports", registry: "Asset registry" }[viewName] || "Overview";
    $$(".view").forEach(section => section.classList.toggle("active", section.id === `view-${viewName}`));
    $$(".nav-link").forEach(button => button.classList.toggle("active", button.dataset.view === viewName));
    $("#breadcrumb-current").textContent = title;
    document.title = `Epson Service Desk · ${title}`;
    $("#sidebar").classList.remove("mobile-open");
    $("#sidebar-scrim").classList.remove("open");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderPmChecklist(report) {
    if (report.service_type !== "Preventive") return "";
    const checkedItems = new Set(Array.isArray(report.pm_checklist) ? report.pm_checklist : []);
    const rows = Object.entries(pmChecklistLabels).map(([key, label]) => {
      const checked = checkedItems.has(key);
      return `<li class="drawer-check-item ${checked ? "checked" : "not-checked"}"><span class="drawer-checkmark">${checked ? "✓" : "–"}</span><span>${escapeHTML(label)}</span><strong>${checked ? "Done" : "Not recorded"}</strong></li>`;
    }).join("");
    return `<section class="drawer-section pm-drawer-section"><div class="pm-drawer-heading"><h3>Preventive maintenance checklist</h3><span>${checkedItems.size} / ${Object.keys(pmChecklistLabels).length} done</span></div><ul class="drawer-check-list">${rows}</ul></section>`;
  }

  function openReport(reportId) {
    const report = state.reports.find(item => item.report_id === reportId);
    if (!report) return;
    const drawer = $("#report-drawer");
    const content = $("#drawer-content");
    const photoMarkup = report.photos?.length ? `<div class="drawer-photos">${report.photos.map((url, index) => `<a href="${escapeHTML(url)}" target="_blank" rel="noopener" aria-label="Open site photo ${index + 1}"><img loading="lazy" src="${escapeHTML(url)}" alt="Site photo ${index + 1}"></a>`).join("")}</div>` : '<p>No site photos were attached to this report.</p>';
    content.innerHTML = `<div class="drawer-report-kicker">SERVICE REPORT · ${escapeHTML(report.report_id)}</div><h2 class="drawer-title">${escapeHTML(report.company_name)}</h2><p class="drawer-subtitle">${escapeHTML(report.department_name)} · ${escapeHTML(report.company_location || "Client site")}</p>
      <div class="drawer-status-row">${statusBadge(report.status)}<span class="drawer-date">Visited ${escapeHTML(formatDate(report.visit_date))}</span></div>
      <div class="drawer-device-card"><span class="drawer-device-icon">${printerIcon}</span><span><strong>${escapeHTML(report.printer_model)}</strong><small>Serial number · ${escapeHTML(report.serial_number)}</small></span></div>
      <div class="drawer-info-grid"><div class="drawer-info"><small>Technician</small><strong>${escapeHTML(report.technician_name || "—")}</strong></div><div class="drawer-info"><small>Visit type</small><strong>${escapeHTML(report.service_type || "—")}</strong></div><div class="drawer-info"><small>Meter reading</small><strong>${escapeHTML(report.meter_reading ? `${report.meter_reading} pages` : "Not recorded")}</strong></div><div class="drawer-info"><small>Submitted</small><strong>${escapeHTML(formatDate(report.submitted_at, { day: "numeric", month: "short", year: "numeric" }))}</strong></div></div>
      <section class="drawer-section"><h3>Issue observed</h3><p>${escapeHTML(report.issue_summary || "—")}</p></section>
      <section class="drawer-section"><h3>Work performed</h3><p>${escapeHTML(report.work_performed || "—")}</p></section>
      ${renderPmChecklist(report)}
      <section class="drawer-section"><h3>Parts replaced</h3><p>${escapeHTML(report.parts_replaced || "No parts recorded")}</p></section>
      ${report.follow_up ? `<section class="drawer-section"><h3>Next action</h3><p>${escapeHTML(report.follow_up)}</p></section>` : ""}
      <section class="drawer-section"><h3>Site photos · ${report.photo_count || 0}</h3>${photoMarkup}</section>`;
    drawer.classList.add("open");
    drawer.setAttribute("aria-hidden", "false");
    $("#report-drawer-backdrop").classList.add("open");
    document.body.style.overflow = "hidden";
  }

  function closeDrawer() {
    $("#report-drawer").classList.remove("open");
    $("#report-drawer").setAttribute("aria-hidden", "true");
    $("#report-drawer-backdrop").classList.remove("open");
    document.body.style.overflow = "";
  }

  function openModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    if (id === "printer-modal") {
      const clientSelect = $("#printer-form select[name='company_id']");
      if (clientSelect.value) clientSelect.dispatchEvent(new Event("change"));
    }
    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");
    const focusable = $("input,select,button", modal);
    window.setTimeout(() => focusable?.focus(), 80);
  }

  function closeModal(modal) {
    modal.classList.remove("open");
    modal.setAttribute("aria-hidden", "true");
  }

  function clearFormError(form) {
    const error = $(".form-error", form);
    if (error) error.textContent = "";
  }

  function displayFormError(form, message) {
    const error = $(".form-error", form);
    if (error) error.textContent = message;
  }

  async function refreshData() {
    const [dashboard, reports] = await Promise.all([api("/api/dashboard"), api("/api/reports")]);
    state.summary = dashboard.summary || {};
    state.activity = dashboard.activity || [];
    state.companies = dashboard.companies || [];
    state.departments = dashboard.departments || [];
    state.printers = dashboard.printers || [];
    state.reports = reports || dashboard.reports || [];
    renderAll();
  }

  function bindEvents() {
    $$(".nav-link").forEach(button => button.addEventListener("click", () => setView(button.dataset.view)));
    $$('[data-view-link]').forEach(button => button.addEventListener("click", () => setView(button.dataset.viewLink)));
    $$('[data-modal]').forEach(button => button.addEventListener("click", () => openModal(button.dataset.modal)));
    $("#mobile-menu").addEventListener("click", () => {
      $("#sidebar").classList.add("mobile-open");
      $("#sidebar-scrim").classList.add("open");
    });
    $("#sidebar-scrim").addEventListener("click", () => {
      $("#sidebar").classList.remove("mobile-open");
      $("#sidebar-scrim").classList.remove("open");
    });
    $$(".modal-backdrop").forEach(modal => {
      modal.addEventListener("click", event => { if (event.target === modal) closeModal(modal); });
      $(".modal-close", modal).addEventListener("click", () => closeModal(modal));
      $(".modal-cancel", modal)?.addEventListener("click", () => closeModal(modal));
    });
    $("#drawer-close").addEventListener("click", closeDrawer);
    $("#report-drawer-backdrop").addEventListener("click", closeDrawer);
    $("#report-search").addEventListener("input", renderReportTable);
    $("#company-filter").addEventListener("change", renderReportTable);
    $("#status-filter").addEventListener("change", renderReportTable);
    $("#registry-search").addEventListener("input", renderRegistry);
    $("#global-search").addEventListener("input", event => {
      const search = $("#report-search");
      search.value = event.target.value;
      setView("reports");
      renderReportTable();
    });
    document.addEventListener("keydown", event => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        $("#global-search").focus();
      }
      if (event.key === "Escape") {
        closeDrawer();
        $$(".modal-backdrop.open").forEach(closeModal);
        $("#sidebar").classList.remove("mobile-open");
        $("#sidebar-scrim").classList.remove("open");
      }
      if ((event.key === "Enter" || event.key === " ") && event.target.matches("tr[data-report-id], .followup-item[data-report-id]")) {
        event.preventDefault();
        openReport(event.target.dataset.reportId);
      }
    });
    document.addEventListener("click", event => {
      const addDepartmentButton = event.target.closest("[data-add-department-company-id]");
      if (addDepartmentButton) {
        openModal("department-modal");
        const companySelect = $("#department-form select[name='company_id']");
        companySelect.value = addDepartmentButton.dataset.addDepartmentCompanyId;
        window.setTimeout(() => $("#department-form input[name='department_name']").focus(), 90);
        return;
      }
      const row = event.target.closest("[data-report-id]");
      if (row) openReport(row.dataset.reportId);
    });

    $("#department-form select[name='company_id']").addEventListener("change", event => {
      const printerCompany = $("#printer-form select[name='company_id']");
      if (printerCompany.value !== event.target.value) printerCompany.value = event.target.value;
    });
    $("#printer-form select[name='company_id']").addEventListener("change", async event => {
      const departmentSelect = $("#printer-form select[name='department_id']");
      const companyId = event.target.value;
      departmentSelect.disabled = true;
      departmentSelect.innerHTML = '<option value="">Loading departments…</option>';
      if (!companyId) {
        departmentSelect.innerHTML = '<option value="">Choose a client first</option>';
        return;
      }
      try {
        const departments = await api(`/api/departments?company_id=${encodeURIComponent(companyId)}`);
        departmentSelect.innerHTML = departments.length ? '<option value="">Select a department</option>' + departments.map(department => `<option value="${escapeHTML(department.department_id)}">${escapeHTML(department.department_name)}</option>`).join("") : '<option value="">Add a department first</option>';
        departmentSelect.disabled = departments.length === 0;
      } catch (error) {
        departmentSelect.innerHTML = '<option value="">Could not load departments</option>';
        showToast(error.message, true);
      }
    });

    $("#company-form").addEventListener("submit", async event => {
      event.preventDefault();
      const form = event.currentTarget;
      clearFormError(form);
      const submit = $("button[type='submit']", form);
      submit.disabled = true;
      try {
        await api("/api/companies", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
        form.reset();
        closeModal($("#company-modal"));
        await refreshData();
        showToast("Client added to the Excel registry.");
      } catch (error) { displayFormError(form, error.message); }
      finally { submit.disabled = false; }
    });

    $("#department-form").addEventListener("submit", async event => {
      event.preventDefault();
      const form = event.currentTarget;
      clearFormError(form);
      const submit = $("button[type='submit']", form);
      submit.disabled = true;
      try {
        await api("/api/departments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
        form.reset();
        closeModal($("#department-modal"));
        await refreshData();
        showToast("Department added. It is now available in technician reports.");
      } catch (error) { displayFormError(form, error.message); }
      finally { submit.disabled = false; }
    });

    $("#printer-form").addEventListener("submit", async event => {
      event.preventDefault();
      const form = event.currentTarget;
      clearFormError(form);
      const submit = $("button[type='submit']", form);
      submit.disabled = true;
      try {
        await api("/api/printers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
        form.reset();
        $("#printer-form select[name='department_id']").disabled = true;
        $("#printer-form select[name='department_id']").innerHTML = '<option value="">Choose a client first</option>';
        closeModal($("#printer-modal"));
        await refreshData();
        showToast("Printer registered. Technicians can now select its exact serial number.");
      } catch (error) { displayFormError(form, error.message); }
      finally { submit.disabled = false; }
    });
  }

  document.addEventListener("DOMContentLoaded", async () => {
    bindEvents();
    try {
      await refreshData();
    } catch (error) {
      showToast(`Could not load the Excel service database: ${error.message}`, true);
      $("#recent-report-rows").innerHTML = '<tr><td colspan="6" class="table-loading">Unable to connect to the service database.</td></tr>';
    }
  });
})();
