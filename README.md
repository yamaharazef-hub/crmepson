# Epson Service Desk

A Python / Flask service-maintenance workspace with two browser experiences:

- **Service leader dashboard** (`/`) — fleet metrics, follow-up queue, service report review, photo viewer, and client / department / printer registration.
- **Mobile technician app** (`/technician`) — a responsive on-site report form with dependent company → department → registered Epson printer selectors, service notes, outcome, a preventive-maintenance checklist, meter reading, parts, and site photos.

The registry and reports are stored in a local **Excel workbook**, not SQLite. Each company also gets its own upload folder for report photos.

## Run locally

On Windows, double-click `run_windows.bat` to create the virtual environment, install dependencies, and launch the app. For a manual setup, use:

```bash
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python app.py
```

Open `http://localhost:5000` for the leader dashboard and `http://localhost:5000/technician` for the technician app. The first launch creates `storage/epson_service.xlsx` with clearly fictional demo clients, departments, printers, and sample reports. The workbook is the system of record; it is intentionally ignored by Git.

Set `CRM_DATA_DIR=/path/to/service-data` to move the workbook and company folders outside the repository. The same directory contains:

```text
<CRM_DATA_DIR>/
├── epson_service.xlsx
└── companies/
    └── <company-name>-<id>/
        └── <report-reference>/
            └── <uploaded-photo>.jpg
```

The workbook has `Companies`, `Departments`, `Printers`, and `Reports` sheets. It is created with frozen headers, filters, and readable column widths. Back up the workbook and `companies/` together.

## Service flow

1. The service leader adds a client, adds its departments, then registers each printer and its serial number in **Asset registry**.
2. A technician selects company → department → printer from those registry records. The serial is displayed read-only and is copied from the selected workbook record; it is never free-typed into a report.
3. The technician submits the visit details and optional images. The report and photo paths are written to the workbook under that company's folder.
4. The leader sees the new report, status, exact serial, notes, and photos in the dashboard and report detail drawer.

The app validates company / department / printer ownership again on the server, rejects duplicate registered serials, allows JPG / PNG / WEBP uploads only, and limits each request to 16 MB and 8 images.

## API and verification

Useful endpoints include `GET /api/dashboard`, `GET /api/companies`, `GET /api/departments?company_id=…`, `GET /api/printers?company_id=…&department_id=…`, `GET /api/reports`, and the matching `POST` endpoints for registry entries and technician reports. The asset registry includes an Excel workbook download for backups (`GET /api/export/excel`). `GET /health` is a lightweight health check.

Run automated tests with:

```bash
python -m unittest discover -s tests -v
```

## Deployment note

This starter is designed as a single-process internal prototype. It does not include user accounts, role-based access control, TLS termination, or multi-process Excel locking. Before publishing it to the internet or using real client records, add company-approved authentication / authorization, run behind HTTPS, configure backups and retention, and keep the workbook on storage with appropriate access controls. For a multi-user production deployment, consider migrating the Excel-backed repository to a transactional database while retaining Excel import / export.
