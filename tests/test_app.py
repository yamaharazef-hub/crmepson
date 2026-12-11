import base64
import tempfile
import unittest
from io import BytesIO
from pathlib import Path

from openpyxl import load_workbook

from app import create_app


class ServiceDeskTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.storage = Path(self.temporary_directory.name) / "service-data"
        self.app = create_app(self.storage)
        self.app.config.update(TESTING=True)
        self.client = self.app.test_client()

    def tearDown(self):
        self.temporary_directory.cleanup()

    def register_printer(self, company_name="Test Printworks", serial_number="MY-SERIAL-001"):
        company_response = self.client.post("/api/companies", json={
            "company_name": company_name,
            "location": "Puchong, Selangor",
        })
        self.assertEqual(company_response.status_code, 201)
        company = company_response.get_json()
        department_response = self.client.post("/api/departments", json={
            "company_id": company["company_id"],
            "department_name": "Production",
        })
        self.assertEqual(department_response.status_code, 201)
        department = department_response.get_json()
        printer_response = self.client.post("/api/printers", json={
            "company_id": company["company_id"],
            "department_id": department["department_id"],
            "model": "WorkForce Pro WF-C5890",
            "serial_number": serial_number,
            "location": "Level 2 · Print room",
        })
        self.assertEqual(printer_response.status_code, 201)
        return company, department, printer_response.get_json()

    def test_dashboard_and_seeded_excel_registry(self):
        response = self.client.get("/api/dashboard")
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertGreaterEqual(data["summary"]["company_count"], 3)
        self.assertGreaterEqual(data["summary"]["printer_count"], 7)
        self.assertTrue(data["reports"])
        for company in data["companies"]:
            self.assertTrue((self.storage / "companies" / company["company_folder"]).is_dir())
        self.assertEqual(self.client.get("/health").get_json()["database"], "excel")
        self.assertTrue((self.storage / "epson_service.xlsx").exists())
        export = self.client.get("/api/export/excel")
        self.assertEqual(export.status_code, 200)
        self.assertIn("epson-service-database.xlsx", export.headers.get("Content-Disposition", ""))
        export.close()

    def test_dashboard_and_technician_views_include_the_new_workflows(self):
        dashboard_html = self.client.get("/").get_data(as_text=True)
        technician_html = self.client.get("/technician").get_data(as_text=True)
        self.assertIn("Departments by client", dashboard_html)
        script_response = self.client.get("/static/js/dashboard.js")
        script_text = script_response.get_data(as_text=True)
        script_response.close()
        self.assertIn("data-add-department-company-id", script_text)
        self.assertIn("Preventive maintenance checklist", technician_html)
        self.assertIn('value="exterior_clean"', technician_html)
        self.assertIn('value="connectivity"', technician_html)

    def test_existing_client_can_receive_an_additional_department(self):
        company = next(item for item in self.client.get("/api/companies").get_json() if item["company_id"] == "co-meridian")
        response = self.client.post("/api/departments", json={
            "company_id": company["company_id"],
            "department_name": "Customer Support",
        })
        self.assertEqual(response.status_code, 201)
        departments = self.client.get(f"/api/departments?company_id={company['company_id']}").get_json()
        self.assertIn("Customer Support", [item["department_name"] for item in departments])

    def test_registered_serial_is_unique(self):
        company, department, _printer = self.register_printer()
        duplicate = self.client.post("/api/printers", json={
            "company_id": company["company_id"],
            "department_id": department["department_id"],
            "model": "Another model",
            "serial_number": "MY-SERIAL-001",
            "location": "Room 2",
        })
        self.assertEqual(duplicate.status_code, 409)
        self.assertIn("already registered", duplicate.get_json()["error"])

    def test_preventive_report_saves_completed_checklist_to_excel(self):
        company, department, printer = self.register_printer()
        common_data = {
            "company_id": company["company_id"],
            "department_id": department["department_id"],
            "printer_id": printer["printer_id"],
            "technician_name": "Taylor Technician",
            "visit_date": "2026-12-10",
            "service_type": "Preventive",
            "status": "completed",
            "issue_summary": "Scheduled preventive maintenance visit.",
            "work_performed": "Completed the selected checks and test print.",
        }
        missing_checklist = self.client.post("/api/reports", data=common_data, content_type="multipart/form-data")
        self.assertEqual(missing_checklist.status_code, 400)
        self.assertIn("checklist item", missing_checklist.get_json()["error"])

        response = self.client.post("/api/reports", data={
            **common_data,
            "pm_checklist": ["exterior_clean", "print_quality"],
        }, content_type="multipart/form-data")
        self.assertEqual(response.status_code, 201, response.get_json())
        report = response.get_json()["report"]
        self.assertEqual(report["pm_checklist"], ["exterior_clean", "print_quality"])

        workbook = load_workbook(self.storage / "epson_service.xlsx", data_only=True)
        sheet = workbook["Reports"]
        headers = [cell.value for cell in sheet[1]]
        checklist_column = headers.index("pm_checklist") + 1
        self.assertEqual(sheet.cell(row=sheet.max_row, column=checklist_column).value, '["exterior_clean", "print_quality"]')
        workbook.close()

    def test_older_workbook_is_migrated_with_checklist_column(self):
        workbook_path = self.storage / "epson_service.xlsx"
        workbook = load_workbook(workbook_path)
        reports = workbook["Reports"]
        headers = [cell.value for cell in reports[1]]
        if "pm_checklist" in headers:
            reports.delete_cols(headers.index("pm_checklist") + 1)
        workbook.save(workbook_path)
        workbook.close()

        create_app(self.storage)
        migrated = load_workbook(workbook_path, read_only=True, data_only=True)
        reports = migrated["Reports"]
        headers = [cell.value for cell in reports[1]]
        self.assertIn("pm_checklist", headers)
        report_rows = list(reports.iter_rows(min_row=2, values_only=True))
        checklist_index = headers.index("pm_checklist")
        sample_preventive = next(row for row in report_rows if row[0] == "SR-DEMO-2602")
        self.assertIn("exterior_clean", sample_preventive[checklist_index])
        migrated.close()

    def test_report_uses_registered_serial_and_stores_photos_in_company_folder(self):
        company, department, printer = self.register_printer("Puchong Office")
        one_pixel_png = base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jg2kAAAAASUVORK5CYII="
        )
        response = self.client.post("/api/reports", data={
            "company_id": company["company_id"],
            "department_id": department["department_id"],
            "printer_id": printer["printer_id"],
            "technician_name": "Taylor Technician",
            "visit_date": "2026-12-10",
            "service_type": "Corrective",
            "status": "completed",
            "issue_summary": "=HYPERLINK(\"https://example.invalid\",\"check\")",
            "work_performed": "Cleaned rollers and ran a successful test print.",
            "meter_reading": "1820",
            "parts_replaced": "",
            "follow_up": "",
            "photos": (BytesIO(one_pixel_png), "site-photo.png"),
        }, content_type="multipart/form-data")
        self.assertEqual(response.status_code, 201, response.get_json())
        report = response.get_json()["report"]
        self.assertEqual(report["serial_number"], printer["serial_number"])
        self.assertEqual(report["photo_count"], 1)
        self.assertTrue(report["photos"][0].startswith("/uploads/puchong-office-"))
        photo_response = self.client.get(report["photos"][0])
        self.assertEqual(photo_response.status_code, 200)
        photo_response.close()

        workbook = load_workbook(self.storage / "epson_service.xlsx", data_only=False)
        report_sheet = workbook["Reports"]
        self.assertEqual(report_sheet.max_row, 8)  # Header + six demo visits + this report
        issue_cell = report_sheet.cell(row=report_sheet.max_row, column=10)
        self.assertEqual(issue_cell.data_type, "s")
        self.assertTrue(str(issue_cell.value).startswith("=HYPERLINK"))
        workbook.close()

        company_folder = next((self.storage / "companies").glob("puchong-office-*/"))
        self.assertTrue((company_folder / report["report_id"]).is_dir())

    def test_report_rejects_printer_from_another_company_department(self):
        first_company, first_department, _first_printer = self.register_printer("First Printworks")
        second_company, second_department, second_printer = self.register_printer("Second Printworks", "MY-SERIAL-002")
        response = self.client.post("/api/reports", data={
            "company_id": first_company["company_id"],
            "department_id": first_department["department_id"],
            "printer_id": second_printer["printer_id"],
            "technician_name": "Taylor Technician",
            "visit_date": "2026-12-10",
            "service_type": "Corrective",
            "status": "completed",
            "issue_summary": "Paper feed issue.",
            "work_performed": "Removed paper and tested.",
        }, content_type="multipart/form-data")
        self.assertEqual(response.status_code, 409)
        self.assertIn("not registered", response.get_json()["error"])
        self.assertNotEqual(first_company["company_id"], second_company["company_id"])
        self.assertNotEqual(first_department["department_id"], second_department["department_id"])

    def test_follow_up_requires_a_next_action(self):
        company, department, printer = self.register_printer()
        response = self.client.post("/api/reports", data={
            "company_id": company["company_id"],
            "department_id": department["department_id"],
            "printer_id": printer["printer_id"],
            "technician_name": "Taylor Technician",
            "visit_date": "2026-12-10",
            "service_type": "Inspection",
            "status": "follow_up",
            "issue_summary": "Noise from feed roller.",
            "work_performed": "Inspected roller; no parts carried.",
            "follow_up": "",
        }, content_type="multipart/form-data")
        self.assertEqual(response.status_code, 400)
        self.assertIn("follow-up action", response.get_json()["error"])


if __name__ == "__main__":
    unittest.main()
