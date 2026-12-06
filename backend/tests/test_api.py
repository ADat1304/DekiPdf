import io
from pathlib import Path
from fastapi.testclient import TestClient
from openpyxl import load_workbook

from app.database import init_db_with_retry
from app.main import app

init_db_with_retry()
client = TestClient(app)


def test_health():
    res = client.get("/api/v1/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert "db_dialect" in body
    assert "storage_mode" in body


def test_extract_flagged_heuristic_respects_user_input():
    payload = {
        "document_title": "IELTS Reading Sample.pdf",
        "provider": "heuristic",
        "items": [
            {
                "id": "ann-1",
                "page_number": 2,
                "item_type": "highlight",
                "selected_text": "ubiquitous",
                "user_input": "có mặt ở khắp mọi nơi",
                "context_text": "Smartphones have become ubiquitous in modern classrooms.",
            },
            {
                "id": "ann-2",
                "page_number": 3,
                "item_type": "note",
                "selected_text": "Not only did she finish early",
                "user_input": "Đảo ngữ Not only: Not only + trợ động từ + S + V",
                "context_text": "Not only did she finish early, but she also helped others.",
            },
        ],
    }
    res = client.post("/api/v1/extractions/flagged", json=payload)
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "completed"
    assert data["flagged_count"] == 2
    assert len(data["drafts"]) == 2
    assert data["drafts"][0]["term"] == "ubiquitous"
    assert data["drafts"][0]["definition"] == "có mặt ở khắp mọi nơi"
    assert data["drafts"][1]["source_type"] == "note"
    assert "Đảo ngữ Not only" in data["drafts"][1]["term"]


def test_document_upload_annotation_extraction_and_reopen():
    sample_pdf = Path(__file__).resolve().parents[2] / "frontend" / "public" / "sample-english-reading.pdf"
    pdf_bytes = sample_pdf.read_bytes()

    # 1. Upload PDF
    up = client.post(
        "/api/v1/documents/upload",
        files={"file": ("sample-test.pdf", pdf_bytes, "application/pdf")},
        data={"total_pages": "2", "has_text_layer": "true"},
    )
    assert up.status_code == 200
    doc = up.json()["document"]
    doc_id = doc["id"]

    try:
        # 2. Download PDF back
        dl = client.get(f"/api/v1/documents/{doc_id}/file")
        assert dl.status_code == 200
        assert dl.content == pdf_bytes

        # 3. Create annotation
        ann_res = client.post(
            f"/api/v1/documents/{doc_id}/annotations",
            json={
                "page_number": 1,
                "item_type": "highlight",
                "selected_text": "ubiquitous",
                "user_input": "có mặt khắp nơi",
                "context_text": "mobile technology has become ubiquitous",
                "anchor_json": {"rects": [{"x": 0.1, "y": 0.2, "width": 0.1, "height": 0.02}]},
                "color": "amber",
                "is_flagged": True,
            },
        )
        assert ann_res.status_code == 200
        ann_id = ann_res.json()["id"]

        # 4. Run heuristic extraction persisted to DB
        ext_res = client.post(
            "/api/v1/extractions/flagged",
            json={
                "document_id": doc_id,
                "document_title": doc["title"],
                "provider": "heuristic",
                "items": [
                    {
                        "id": ann_id,
                        "page_number": 1,
                        "item_type": "highlight",
                        "selected_text": "ubiquitous",
                        "user_input": "có mặt khắp nơi",
                        "context_text": "mobile technology has become ubiquitous",
                    }
                ],
            },
        )
        assert ext_res.status_code == 200
        assert ext_res.json()["added_count"] == 1

        # 5. Workspace returns document + annotation + draft
        ws = client.get(f"/api/v1/documents/{doc_id}")
        assert ws.status_code == 200
        ws_data = ws.json()
        assert len(ws_data["annotations"]) == 1
        assert len(ws_data["drafts"]) == 1

        # 6. Delete annotation -> flashcard draft stays preserved (ON DELETE SET NULL)
        del_ann = client.delete(f"/api/v1/annotations/{ann_id}")
        assert del_ann.status_code == 200
        ws2 = client.get(f"/api/v1/documents/{doc_id}").json()
        assert len(ws2["annotations"]) == 0
        assert len(ws2["drafts"]) == 1
        assert ws2["drafts"][0]["annotation_id"] is None
    finally:
        client.delete(f"/api/v1/documents/{doc_id}")


def test_export_xlsx():
    payload = {
        "document_title": "Unit 1 Vocabulary",
        "config": {
            "export_format": "xlsx",
            "include_header": True,
        },
        "cards": [
            {
                "term": "resilient",
                "definition": "kiên cường, hồi phục nhanh",
                "page_number": 4,
                "source_type": "highlight",
            }
        ],
    }
    res = client.post("/api/v1/exports", json=payload)
    assert res.status_code == 200
    wb = load_workbook(io.BytesIO(res.content))
    ws = wb.active
    assert ws.cell(row=1, column=1).value == "Term"
    assert ws.cell(row=2, column=1).value == "resilient"
    assert ws.cell(row=2, column=2).value == "kiên cường, hồi phục nhanh"
    assert ws.cell(row=2, column=3).value == 4


def test_export_txt_delimiter_conflict_br05():
    payload = {
        "document_title": "Conflict Test",
        "config": {
            "export_format": "txt",
            "term_def_delimiter": ";",
            "card_delimiter": "\n",
            "include_header": False,
            "escape_strategy": "quote",
        },
        "cards": [
            {
                "term": "however; nevertheless",
                "definition": "tuy nhiên",
                "page_number": 1,
                "source_type": "highlight",
            }
        ],
    }
    res = client.post("/api/v1/exports", json=payload)
    assert res.status_code == 200
    assert res.headers.get("X-Delimiter-Conflicts") == "1"
    assert res.text == '"however; nevertheless";tuy nhiên'
