from __future__ import annotations

import json
import os
import re
import threading
import unicodedata
import uuid
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from flask import Flask, jsonify, render_template, request, send_file, send_from_directory
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from werkzeug.utils import secure_filename


SHEETS: dict[str, list[str]] = {
    "Companies": ["company_id", "company_name", "location", "company_folder", "created_at"],
    "Departments": ["department_id", "company_id", "department_name", "created_at"],
    "Printers": [
        "printer_id", "company_id", "department_id", "model", "serial_number",
        "location", "status", "registered_at",
    ],
    "Reports": [
        "report_id", "company_id", "department_id", "printer_id", "serial_number_snapshot",
        "technician_name", "visit_date", "service_type", "status", "issue_summary",
        "work_performed", "meter_reading", "parts_replaced", "follow_up", "pm_checklist",
        "photo_paths", "submitted_at",
    ],
}

PM_CHECKLIST_ITEMS = {
    "exterior_clean": "Clean exterior and control panel",
    "paper_path": "Inspect paper path and remove debris",
    "feed_rollers": "Check feed rollers, trays and paper guides",
    "consumables": "Check ink, toner and maintenance box levels",
    "print_quality": "Run a print-quality or nozzle-check test",
    "function_test": "Test duplex, scan or copy functions where fitted",
    "connectivity": "Confirm connection and check for error messages",
    "meter_recorded": "Record the page meter and document any parts used",
}

ALLOWED_PHOTO_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
MAX_PHOTOS_PER_REPORT = 8


def _slugify(value: str) -> str:
    normalized = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", normalized.lower()).strip("-")
    return slug or "company"


def _cell_value(value: Any) -> Any:
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return value


def _now_iso() -> str:
    return datetime.now().replace(microsecond=0).isoformat()


def _seed_workbook(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    workbook = Workbook()
    first = workbook.active
    first.title = "Companies"
    for sheet_name, headers in SHEETS.items():
        sheet = first if sheet_name == "Companies" else workbook.create_sheet(sheet_name)
        sheet.append(headers)
        sheet.freeze_panes = "A2"
        sheet.auto_filter.ref = "A1:{}1".format(chr(64 + len(headers)))
        for cell in sheet[1]:
            cell.font = Font(name="Aptos", bold=True, color="FFFFFF", size=10)
            cell.fill = PatternFill("solid", fgColor="1769E0")
            cell.alignment = Alignment(vertical="center")
        sheet.row_dimensions[1].height = 26
        for index, header in enumerate(headers, start=1):
            sheet.column_dimensions[chr(64 + index)].width = min(max(len(header) + 5, 15), 28)

    created_at = _now_iso()
    companies = [
        ["co-meridian", "Meridian Creative Group", "Kuala Lumpur", "meridian-creative-group-demo", created_at],
        ["co-pacifica", "Pacifica Meditech Sdn Bhd", "Petaling Jaya, Selangor", "pacifica-meditech-demo", created_at],
        ["co-atlas", "Atlas Architecture Studio", "Shah Alam, Selangor", "atlas-architecture-demo", created_at],
    ]
    departments = [
        ["dept-meridian-print", "co-meridian", "Print & Design", created_at],
        ["dept-meridian-finance", "co-meridian", "Finance", created_at],
        ["dept-meridian-ops", "co-meridian", "Operations", created_at],
        ["dept-pacifica-admin", "co-pacifica", "Administration", created_at],
        ["dept-pacifica-billing", "co-pacifica", "Billing & Records", created_at],
        ["dept-atlas-studio", "co-atlas", "Design Studio", created_at],
        ["dept-atlas-admin", "co-atlas", "Administration", created_at],
    ]
    printers = [
        ["prn-mcg-001", "co-meridian", "dept-meridian-print", "WorkForce Pro WF-C5790", "X8KY014872", "Level 6 · Print room", "Active", created_at],
        ["prn-mcg-002", "co-meridian", "dept-meridian-finance", "EcoTank Pro ET-5880", "X9LA206319", "Level 3 · Finance office", "Active", created_at],
        ["prn-mcg-003", "co-meridian", "dept-meridian-ops", "WorkForce Enterprise AM-C4000", "X7QC039144", "Level 2 · Operations hub", "Active", created_at],
        ["prn-pm-001", "co-pacifica", "dept-pacifica-admin", "WorkForce Pro WF-C5890", "X8JH103592", "Main office · Reception", "Active", created_at],
        ["prn-pm-002", "co-pacifica", "dept-pacifica-billing", "EcoTank L15150", "X9BM073618", "Records room · Bay B", "Active", created_at],
        ["prn-aa-001", "co-atlas", "dept-atlas-studio", "SureColor P7500", "X6ST058237", "Plot room · West wing", "Active", created_at],
        ["prn-aa-002", "co-atlas", "dept-atlas-admin", "WorkForce Pro WF-4830", "X8NV921540", "Admin counter", "Active", created_at],
    ]
    today = date.today()
    demo_reports = [
        ("SR-DEMO-2601", "co-meridian", "dept-meridian-print", "prn-mcg-001", (today - timedelta(days=1)).isoformat(), "Corrective", "completed", "Cyan output was faded on graphics-heavy jobs.", "Cleaned the printhead, ran a nozzle check and calibrated colour density. Test sheet approved by the site contact.", "18,420", "", ""),
        ("SR-DEMO-2602", "co-pacifica", "dept-pacifica-billing", "prn-pm-002", (today - timedelta(days=2)).isoformat(), "Preventive", "completed", "Routine quarterly inspection and print quality check.", "Cleaned paper path and scanner glass, checked ink levels, verified duplex feed and printed a five-page test set.", "9,805", "", ""),
        ("SR-DEMO-2603", "co-atlas", "dept-atlas-studio", "prn-aa-001", (today - timedelta(days=4)).isoformat(), "Corrective", "follow_up", "Media skew on 24-inch matte stock; alignment varies between jobs.", "Re-seated roll media and checked pinch rollers. Monitor a longer production run; replacement roller recommended if skew returns.", "4,291", "Pickup roller inspection", "Arrange a follow-up visit after the studio's next production run."),
        ("SR-DEMO-2604", "co-meridian", "dept-meridian-finance", "prn-mcg-002", (today - timedelta(days=8)).isoformat(), "Preventive", "completed", "Scheduled service; no user-reported fault.", "Inspected waste ink box, cleaned scanner glass and confirmed network printing from two workstations.", "12,031", "", ""),
        ("SR-DEMO-2605", "co-pacifica", "dept-pacifica-admin", "prn-pm-001", (today - timedelta(days=13)).isoformat(), "Corrective", "completed", "Paper feed warning appeared intermittently from tray two.", "Removed a misaligned stack, cleaned feed rollers and adjusted tray guides. Ran 20-page feed test successfully.", "6,672", "", ""),
        ("SR-DEMO-2606", "co-atlas", "dept-atlas-admin", "prn-aa-002", (today - timedelta(days=27)).isoformat(), "Preventive", "completed", "Monthly check-in and print quality inspection.", "Checked consumables and feed path; confirmed print, scan and copy functions with the site administrator.", "2,470", "", ""),
    ]
    printer_by_id = {row[0]: row for row in printers}
    report_rows = []
    for report_id, company_id, department_id, printer_id, visit_date, kind, status, issue, work, meter, parts, follow_up in demo_reports:
        printer = printer_by_id[printer_id]
        report_rows.append([
            report_id, company_id, department_id, printer_id, printer[4], "Alicia Tan" if company_id != "co-atlas" else "Daniel Lim",
            visit_date, kind, status, issue, work, meter, parts, follow_up,
            json.dumps(list(PM_CHECKLIST_ITEMS) if kind == "Preventive" else []), "[]", _now_iso(),
        ])

    for sheet_name, rows in (("Companies", companies), ("Departments", departments), ("Printers", printers), ("Reports", report_rows)):
        sheet = workbook[sheet_name]
        for row in rows:
            sheet.append(row)
        if sheet.max_column:
            sheet.auto_filter.ref = f"A1:{chr(64 + sheet.max_column)}{sheet.max_row}"
    workbook.save(path)


def _ensure_workbook_schema(path: Path) -> None:
    workbook = load_workbook(path)
    changed = False
    try:
        for sheet_name, headers in SHEETS.items():
            if sheet_name not in workbook.sheetnames:
                sheet = workbook.create_sheet(sheet_name)
                sheet.append(headers)
                changed = True
            else:
                sheet = workbook[sheet_name]
                existing_headers = [cell.value for cell in sheet[1]]
                for header in headers:
                    if header in existing_headers:
                        continue
                    column_number = sheet.max_column + 1
                    sheet.cell(row=1, column=column_number, value=header)
                    existing_headers.append(header)
                    changed = True
            if sheet_name == "Reports":
                report_headers = [cell.value for cell in sheet[1]]
                if "pm_checklist" in report_headers and "report_id" in report_headers and "service_type" in report_headers:
                    checklist_column = report_headers.index("pm_checklist") + 1
                    report_id_column = report_headers.index("report_id") + 1
                    service_type_column = report_headers.index("service_type") + 1
                    for row_number in range(2, sheet.max_row + 1):
                        checklist_cell = sheet.cell(row=row_number, column=checklist_column)
                        report_id = str(sheet.cell(row=row_number, column=report_id_column).value or "")
                        service_type = str(sheet.cell(row=row_number, column=service_type_column).value or "")
                        if not checklist_cell.value and report_id.startswith("SR-DEMO-") and service_type == "Preventive":
                            checklist_cell.value = json.dumps(list(PM_CHECKLIST_ITEMS))
                            changed = True
            for cell in sheet[1]:
                cell.font = Font(name="Aptos", bold=True, color="FFFFFF", size=10)
                cell.fill = PatternFill("solid", fgColor="1769E0")
                cell.alignment = Alignment(vertical="center")
            sheet.freeze_panes = sheet.freeze_panes or "A2"
            sheet.row_dimensions[1].height = 26
            for column_number, cell in enumerate(sheet[1], start=1):
                if sheet.column_dimensions[get_column_letter(column_number)].width is None:
                    sheet.column_dimensions[get_column_letter(column_number)].width = min(max(len(str(cell.value or "")) + 5, 15), 28)
            sheet.auto_filter.ref = f"A1:{get_column_letter(sheet.max_column)}{sheet.max_row}"
        if changed:
            temporary_path = path.with_name(f".{path.stem}-{uuid.uuid4().hex}.schema.xlsx")
            try:
                workbook.save(temporary_path)
                os.replace(temporary_path, path)
            finally:
                if temporary_path.exists():
                    temporary_path.unlink()
    finally:
        workbook.close()


def create_app(storage_dir: str | Path | None = None) -> Flask:
    app = Flask(__name__)
    root = Path(storage_dir or os.environ.get("CRM_DATA_DIR", Path(__file__).resolve().parent / "storage")).resolve()
    uploads = root / "companies"
    workbook_path = root / "epson_service.xlsx"
    root.mkdir(parents=True, exist_ok=True)
    uploads.mkdir(parents=True, exist_ok=True)
    if not workbook_path.exists():
        _seed_workbook(workbook_path)
    _ensure_workbook_schema(workbook_path)

    app.config.update(
        STORAGE_DIR=root,
        UPLOAD_ROOT=uploads,
        WORKBOOK_PATH=workbook_path,
        MAX_CONTENT_LENGTH=16 * 1024 * 1024,
        JSON_SORT_KEYS=False,
    )
    app.extensions["excel_lock"] = threading.RLock()

    def read_sheet(sheet_name: str) -> list[dict[str, Any]]:
        if sheet_name not in SHEETS:
            raise ValueError("Unknown workbook sheet")
        with app.extensions["excel_lock"]:
            workbook = load_workbook(app.config["WORKBOOK_PATH"], read_only=True, data_only=True)
            try:
                if sheet_name not in workbook.sheetnames:
                    return []
                sheet = workbook[sheet_name]
                rows = sheet.iter_rows(values_only=True)
                headers = next(rows, ())
                result = []
                for values in rows:
                    if not values or all(value is None for value in values):
                        continue
                    result.append({
                        str(header): _cell_value(value)
                        for header, value in zip(headers, values)
                        if header is not None
                    })
                return result
            finally:
                workbook.close()

    # Keep one dedicated upload directory ready for every company in the Excel registry.
    for company in read_sheet("Companies"):
        stored_folder = str(company.get("company_folder") or "")
        company_folder = secure_filename(stored_folder) or f"{_slugify(str(company.get('company_name', 'company')))}-{str(company.get('company_id', 'client')).removeprefix('co-')}"
        (uploads / company_folder).mkdir(parents=True, exist_ok=True)

    def append_row(sheet_name: str, record: dict[str, Any]) -> None:
        with app.extensions["excel_lock"]:
            workbook = load_workbook(app.config["WORKBOOK_PATH"])
            try:
                if sheet_name not in workbook.sheetnames:
                    raise ValueError("Workbook is missing the requested sheet")
                sheet = workbook[sheet_name]
                headers = [cell.value for cell in sheet[1]]
                row_number = sheet.max_row + 1
                for column_number, header in enumerate(headers, start=1):
                    value = record.get(header, "")
                    cell = sheet.cell(row=row_number, column=column_number, value=value)
                    if isinstance(value, str):
                        # Treat user-supplied text as text, never as an Excel formula.
                        cell.data_type = "s"
                temp_path = app.config["WORKBOOK_PATH"].with_name(f".{app.config['WORKBOOK_PATH'].stem}-{uuid.uuid4().hex}.tmp.xlsx")
                try:
                    workbook.save(temp_path)
                    os.replace(temp_path, app.config["WORKBOOK_PATH"])
                finally:
                    if temp_path.exists():
                        temp_path.unlink()
            finally:
                workbook.close()

    def get_registry() -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
        return read_sheet("Companies"), read_sheet("Departments"), read_sheet("Printers")

    def get_decorated_reports() -> list[dict[str, Any]]:
        companies, departments, printers = get_registry()
        company_map = {item["company_id"]: item for item in companies}
        department_map = {item["department_id"]: item for item in departments}
        printer_map = {item["printer_id"]: item for item in printers}
        reports = read_sheet("Reports")
        decorated = []
        for report in reports:
            company = company_map.get(report.get("company_id"), {})
            department = department_map.get(report.get("department_id"), {})
            printer = printer_map.get(report.get("printer_id"), {})
            try:
                photos = json.loads(report.get("photo_paths") or "[]")
                if not isinstance(photos, list):
                    photos = []
            except (TypeError, json.JSONDecodeError):
                photos = []
            try:
                pm_checklist = json.loads(report.get("pm_checklist") or "[]")
                if not isinstance(pm_checklist, list):
                    pm_checklist = []
            except (TypeError, json.JSONDecodeError):
                pm_checklist = []
            pm_checklist = [item for item in pm_checklist if item in PM_CHECKLIST_ITEMS]
            decorated.append({
                **report,
                "pm_checklist": pm_checklist,
                "company_name": company.get("company_name", "Unknown company"),
                "company_location": company.get("location", ""),
                "department_name": department.get("department_name", "Unknown department"),
                "printer_model": printer.get("model", "Registered printer"),
                "serial_number": report.get("serial_number_snapshot") or printer.get("serial_number", ""),
                "printer_location": printer.get("location", ""),
                "photos": [f"/uploads/{path}" for path in photos],
                "photo_count": len(photos),
            })
        decorated.sort(key=lambda item: (str(item.get("visit_date", "")), str(item.get("submitted_at", ""))), reverse=True)
        return decorated

    def report_id_exists(report_id: str) -> bool:
        return any(report.get("report_id") == report_id for report in read_sheet("Reports"))

    def error(message: str, status: int = 400):
        return jsonify({"error": message}), status

    @app.get("/")
    def dashboard():
        return render_template("dashboard.html")

    @app.get("/technician")
    def technician():
        return render_template("technician.html")

    @app.get("/health")
    def health():
        return jsonify({"status": "ok", "database": "excel"})

    @app.get("/api/export/excel")
    def export_workbook():
        return send_file(
            app.config["WORKBOOK_PATH"],
            as_attachment=True,
            download_name="epson-service-database.xlsx",
            mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )

    @app.get("/api/companies")
    def companies_list():
        companies = read_sheet("Companies")
        companies.sort(key=lambda item: item.get("company_name", "").lower())
        return jsonify(companies)

    @app.post("/api/companies")
    def companies_create():
        payload = request.get_json(silent=True) or {}
        name = str(payload.get("company_name", "")).strip()
        location = str(payload.get("location", "")).strip()
        if not name or len(name) > 120:
            return error("Enter a company name (up to 120 characters).")
        with app.extensions["excel_lock"]:
            companies = read_sheet("Companies")
            if any(item.get("company_name", "").casefold() == name.casefold() for item in companies):
                return error("That company is already in the registry.", 409)
            company_id = f"co-{uuid.uuid4().hex[:10]}"
            folder = f"{_slugify(name)}-{company_id[3:]}"
            (app.config["UPLOAD_ROOT"] / folder).mkdir(parents=True, exist_ok=True)
            record = {
                "company_id": company_id,
                "company_name": name,
                "location": location,
                "company_folder": folder,
                "created_at": _now_iso(),
            }
            append_row("Companies", record)
        return jsonify(record), 201

    @app.get("/api/departments")
    def departments_list():
        company_id = request.args.get("company_id", "").strip()
        departments = read_sheet("Departments")
        if company_id:
            departments = [item for item in departments if item.get("company_id") == company_id]
        departments.sort(key=lambda item: item.get("department_name", "").lower())
        return jsonify(departments)

    @app.post("/api/departments")
    def departments_create():
        payload = request.get_json(silent=True) or {}
        company_id = str(payload.get("company_id", "")).strip()
        name = str(payload.get("department_name", "")).strip()
        if not company_id or not name or len(name) > 100:
            return error("Choose a company and enter a department name (up to 100 characters).")
        with app.extensions["excel_lock"]:
            companies = read_sheet("Companies")
            if not any(item.get("company_id") == company_id for item in companies):
                return error("Select a company from the registry.")
            departments = read_sheet("Departments")
            if any(item.get("company_id") == company_id and item.get("department_name", "").casefold() == name.casefold() for item in departments):
                return error("That department already exists for this company.", 409)
            record = {
                "department_id": f"dept-{uuid.uuid4().hex[:10]}",
                "company_id": company_id,
                "department_name": name,
                "created_at": _now_iso(),
            }
            append_row("Departments", record)
        return jsonify(record), 201

    @app.get("/api/printers")
    def printers_list():
        company_id = request.args.get("company_id", "").strip()
        department_id = request.args.get("department_id", "").strip()
        printers = read_sheet("Printers")
        if company_id:
            printers = [item for item in printers if item.get("company_id") == company_id]
        if department_id:
            printers = [item for item in printers if item.get("department_id") == department_id]
        printers.sort(key=lambda item: (item.get("model", "").lower(), item.get("serial_number", "")))
        return jsonify(printers)

    @app.post("/api/printers")
    def printers_create():
        payload = request.get_json(silent=True) or {}
        company_id = str(payload.get("company_id", "")).strip()
        department_id = str(payload.get("department_id", "")).strip()
        model = str(payload.get("model", "")).strip()
        serial = str(payload.get("serial_number", "")).strip()
        location = str(payload.get("location", "")).strip()
        if not all((company_id, department_id, model, serial)):
            return error("Company, department, model and serial number are required.")
        if len(model) > 120 or len(serial) > 80 or len(location) > 120:
            return error("One or more asset details are too long.")
        with app.extensions["excel_lock"]:
            companies, departments, printers = get_registry()
            if not any(item.get("company_id") == company_id for item in companies):
                return error("Select a company from the registry.")
            if not any(item.get("department_id") == department_id and item.get("company_id") == company_id for item in departments):
                return error("The department must belong to the selected company.")
            if any(item.get("serial_number", "").casefold() == serial.casefold() for item in printers):
                return error("That serial number is already registered. Each printer must have a unique serial number.", 409)
            record = {
                "printer_id": f"prn-{uuid.uuid4().hex[:10]}",
                "company_id": company_id,
                "department_id": department_id,
                "model": model,
                "serial_number": serial,
                "location": location,
                "status": "Active",
                "registered_at": _now_iso(),
            }
            append_row("Printers", record)
        return jsonify(record), 201

    @app.get("/api/reports")
    def reports_list():
        reports = get_decorated_reports()
        company_id = request.args.get("company_id", "").strip()
        status = request.args.get("status", "").strip().lower()
        query = request.args.get("q", "").strip().casefold()
        if company_id:
            reports = [item for item in reports if item.get("company_id") == company_id]
        if status:
            reports = [item for item in reports if str(item.get("status", "")).lower() == status]
        if query:
            reports = [item for item in reports if query in " ".join(str(item.get(key, "")) for key in (
                "report_id", "company_name", "department_name", "printer_model", "serial_number", "technician_name", "issue_summary",
            )).casefold()]
        return jsonify(reports)

    @app.get("/api/dashboard")
    def dashboard_data():
        companies, departments, printers = get_registry()
        reports = get_decorated_reports()
        today = date.today()
        current_month = today.strftime("%Y-%m")
        this_month = [item for item in reports if str(item.get("visit_date", "")).startswith(current_month)]
        open_items = [item for item in reports if item.get("status") == "follow_up"]
        completed = sum(1 for item in reports if item.get("status") == "completed")
        completion_rate = round((completed / len(reports)) * 100) if reports else 0
        month_keys = []
        for offset in range(5, -1, -1):
            month_date = (today.replace(day=1) - timedelta(days=offset * 28)).replace(day=1)
            month_key = month_date.strftime("%Y-%m")
            if not month_keys or month_keys[-1][0] != month_key:
                month_keys.append((month_key, month_date.strftime("%b")))
        activity = []
        for month_key, label in month_keys:
            matching = [item for item in reports if str(item.get("visit_date", "")).startswith(month_key)]
            activity.append({
                "month": label,
                "total": len(matching),
                "completed": sum(1 for item in matching if item.get("status") == "completed"),
                "follow_up": sum(1 for item in matching if item.get("status") == "follow_up"),
            })
        summary = {
            "company_count": len(companies),
            "department_count": len(departments),
            "printer_count": len(printers),
            "active_printer_count": sum(1 for item in printers if str(item.get("status", "")).lower() == "active"),
            "reports_this_month": len(this_month),
            "follow_up_count": len(open_items),
            "completion_rate": completion_rate,
            "report_count": len(reports),
        }
        return jsonify({
            "summary": summary,
            "activity": activity,
            "reports": reports[:100],
            "companies": companies,
            "departments": departments,
            "printers": printers,
        })

    @app.post("/api/reports")
    def reports_create():
        form = request.form
        company_id = form.get("company_id", "").strip()
        department_id = form.get("department_id", "").strip()
        printer_id = form.get("printer_id", "").strip()
        technician_name = form.get("technician_name", "").strip()
        visit_date = form.get("visit_date", "").strip()
        service_type = form.get("service_type", "").strip()
        status = form.get("status", "completed").strip().lower()
        issue = form.get("issue_summary", "").strip()
        work = form.get("work_performed", "").strip()
        meter_reading = form.get("meter_reading", "").strip()
        parts_replaced = form.get("parts_replaced", "").strip()
        follow_up = form.get("follow_up", "").strip()
        pm_checklist = list(dict.fromkeys(item for item in form.getlist("pm_checklist") if item in PM_CHECKLIST_ITEMS))
        if not all((company_id, department_id, printer_id, technician_name, visit_date, service_type, issue, work)):
            return error("Complete all required service and device details before submitting.")
        if len(technician_name) > 100 or len(issue) > 1200 or len(work) > 2400 or len(parts_replaced) > 500 or len(follow_up) > 1000:
            return error("One or more report fields are too long. Please shorten the text and try again.")
        if service_type not in {"Preventive", "Corrective", "Installation", "Inspection"}:
            return error("Choose a valid service type.")
        if service_type == "Preventive" and not pm_checklist:
            return error("Complete at least one preventive maintenance checklist item before submitting.")
        if status not in {"completed", "follow_up"}:
            return error("Choose a valid service outcome.")
        try:
            parsed_visit_date = datetime.strptime(visit_date, "%Y-%m-%d").date()
        except ValueError:
            return error("Enter a valid service date.")
        if parsed_visit_date > date.today() + timedelta(days=1):
            return error("Service date cannot be in the future.")
        if status == "follow_up" and not follow_up:
            return error("Add a follow-up action when the service needs another visit.")
        if meter_reading and not meter_reading.isdigit():
            return error("Meter reading must be a whole number.")

        companies, departments, printers = get_registry()
        company = next((item for item in companies if item.get("company_id") == company_id), None)
        department = next((item for item in departments if item.get("department_id") == department_id and item.get("company_id") == company_id), None)
        printer = next((item for item in printers if item.get("printer_id") == printer_id and item.get("company_id") == company_id and item.get("department_id") == department_id), None)
        if not company or not department or not printer:
            return error("The selected printer is not registered to this company and department. Refresh the form and select a registered device.", 409)

        photo_files = [photo for photo in request.files.getlist("photos") if photo and photo.filename]
        if len(photo_files) > MAX_PHOTOS_PER_REPORT:
            return error(f"Upload up to {MAX_PHOTOS_PER_REPORT} photos per report.")
        for photo in photo_files:
            extension = Path(secure_filename(photo.filename)).suffix.lower()
            if extension not in ALLOWED_PHOTO_EXTENSIONS:
                return error("Photos must be JPG, PNG or WEBP files.")

        with app.extensions["excel_lock"]:
            report_id = f"SR-{date.today():%y%m%d}-{uuid.uuid4().hex[:5].upper()}"
            while report_id_exists(report_id):
                report_id = f"SR-{date.today():%y%m%d}-{uuid.uuid4().hex[:5].upper()}"
            stored_folder = str(company.get("company_folder") or f"{_slugify(company['company_name'])}-{company_id.removeprefix('co-')}")
            company_folder = secure_filename(stored_folder) or f"{_slugify(company['company_name'])}-{company_id.removeprefix('co-')}"
            report_folder = app.config["UPLOAD_ROOT"] / company_folder / report_id
            report_folder.mkdir(parents=True, exist_ok=True)
            saved_paths: list[str] = []
            try:
                for photo in photo_files:
                    extension = Path(secure_filename(photo.filename)).suffix.lower()
                    filename = f"{uuid.uuid4().hex[:14]}{extension}"
                    photo.save(report_folder / filename)
                    saved_paths.append(f"{company_folder}/{report_id}/{filename}")
                record = {
                    "report_id": report_id,
                    "company_id": company_id,
                    "department_id": department_id,
                    "printer_id": printer_id,
                    "serial_number_snapshot": printer["serial_number"],
                    "technician_name": technician_name,
                    "visit_date": parsed_visit_date.isoformat(),
                    "service_type": service_type,
                    "status": status,
                    "issue_summary": issue,
                    "work_performed": work,
                    "meter_reading": meter_reading,
                    "parts_replaced": parts_replaced,
                    "follow_up": follow_up,
                    "pm_checklist": json.dumps(pm_checklist if service_type == "Preventive" else []),
                    "photo_paths": json.dumps(saved_paths),
                    "submitted_at": _now_iso(),
                }
                append_row("Reports", record)
            except Exception:
                for saved_path in saved_paths:
                    target = app.config["UPLOAD_ROOT"] / saved_path
                    if target.exists():
                        target.unlink()
                raise
        result = next((item for item in get_decorated_reports() if item.get("report_id") == report_id), record)
        return jsonify({"message": "Service report submitted.", "report": result}), 201

    @app.get("/uploads/<path:filename>")
    def uploaded_file(filename: str):
        return send_from_directory(app.config["UPLOAD_ROOT"], filename, as_attachment=False, max_age=3600)

    @app.after_request
    def add_security_headers(response):
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        return response

    @app.errorhandler(413)
    def request_too_large(_error):
        return jsonify({"error": "The upload is too large. Keep each report under 16 MB."}), 413

    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "5000")), debug=os.environ.get("FLASK_DEBUG") == "1")
