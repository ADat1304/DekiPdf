import io
from pathlib import Path
import uuid
from fastapi.testclient import TestClient
from openpyxl import load_workbook

import app.main as main_module
import app.routers.auth as auth_router
from app.database import init_db_with_retry
from app.main import app

init_db_with_retry()
client = TestClient(app)


def _auth_headers_for(email: str, password: str = "testpass123", display_name: str = "Test User") -> dict[str, str]:
    reg = client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": password, "display_name": display_name},
    )
    if reg.status_code == 200:
        token = reg.json()["access_token"]
    else:
        login = client.post("/api/v1/auth/login", json={"email": email, "password": password})
        assert login.status_code == 200, login.text
        token = login.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


client.headers.update(_auth_headers_for("pytest_primary@dekipdf.local", "pytest123", "Pytest Primary"))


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


def test_document_upload_annotation_extraction_and_reopen(monkeypatch, tmp_path):
    monkeypatch.setattr(main_module.settings, "storage_mode", "local")
    monkeypatch.setattr(main_module.settings, "local_storage_dir", str(tmp_path))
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

        # 7. Study SRS flow (Phase 1 Quizlet-style)
        card_id = ws2["drafts"][0]["id"]
        deck_res = client.get(f"/api/v1/documents/{doc_id}/study-cards")
        assert deck_res.status_code == 200
        assert deck_res.json()["summary"]["total"] == 1
        assert deck_res.json()["summary"]["due"] == 1

        rev_easy = client.post(f"/api/v1/study/cards/{card_id}/review", json={"rating": "easy"})
        assert rev_easy.status_code == 200
        assert rev_easy.json()["mastery_level"] == "mastered"
        assert rev_easy.json()["interval_days"] == 4

        deck_after = client.get(f"/api/v1/documents/{doc_id}/study-cards?filter=due").json()
        assert deck_after["summary"]["mastered"] == 1
        assert deck_after["summary"]["due"] == 0
        assert len(deck_after["cards"]) == 0

        sess = client.post(
            "/api/v1/study/sessions",
            json={"document_id": doc_id, "mode": "flip", "total_cards": 1, "known_count": 1},
        )
        assert sess.status_code == 200
        assert sess.json()["known_count"] == 1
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


def test_vocab_folder_file_and_card_flow(monkeypatch, tmp_path):
    monkeypatch.setattr(main_module.settings, "storage_mode", "local")
    monkeypatch.setattr(main_module.settings, "local_storage_dir", str(tmp_path))

    # 1. Create folder
    f_res = client.post("/api/v1/vocab/folders", json={"name": "TOEIC Part 5"})
    assert f_res.status_code == 200
    folder_id = f_res.json()["id"]

    try:
        # 2. Create vocab file inside folder
        vf_res = client.post(
            f"/api/v1/vocab/folders/{folder_id}/files",
            json={"name": "Test 2 - Questions 101-130"},
        )
        assert vf_res.status_code == 200
        file_id = vf_res.json()["file"]["id"]

        # 3. Add card to vocab file
        c_res = client.post(
            f"/api/v1/vocab/files/{file_id}/cards",
            json={"term": "stipend", "definition": "tiền trợ cấp / phụ cấp"},
        )
        assert c_res.status_code == 200
        card_id = c_res.json()["card"]["id"]

        # 4. Verify local JSON snapshot written
        assert (tmp_path / "vocab_files" / f"{file_id}.json").exists()

        # 5. Fetch study cards of vocab file
        deck = client.get(f"/api/v1/vocab/files/{file_id}/study-cards")
        assert deck.status_code == 200
        assert deck.json()["summary"]["total"] == 1
        assert deck.json()["cards"][0]["term"] == "stipend"

        # 6. Remove card from vocab file
        rm = client.delete(f"/api/v1/vocab/files/{file_id}/cards/{card_id}")
        assert rm.status_code == 200
        assert client.get(f"/api/v1/vocab/files/{file_id}/study-cards").json()["summary"]["total"] == 0
    finally:
        client.delete(f"/api/v1/vocab/folders/{folder_id}")


def test_ink_strokes_crud_and_workspace():
    upload_res = client.post(
        "/api/v1/documents/upload",
        files={"file": ("ink-test.pdf", b"%PDF-1.4\n%ink-test-bytes\n", "application/pdf")},
        data={"total_pages": "2", "has_text_layer": "true", "auto_ocr": "false"},
    )
    assert upload_res.status_code == 200
    doc_id = upload_res.json()["document"]["id"]

    try:
        # Create pencil stroke
        s1 = client.post(
            f"/api/v1/documents/{doc_id}/ink-strokes",
            json={
                "page_number": 1,
                "tool": "pencil",
                "color": "#dc2626",
                "stroke_width": 3.0,
                "opacity": 1.0,
                "points_json": [{"x": 0.1, "y": 0.2}, {"x": 0.3, "y": 0.4}],
            },
        )
        assert s1.status_code == 200
        stroke_id = s1.json()["id"]

        # Create typewriter text
        s2 = client.post(
            f"/api/v1/documents/{doc_id}/ink-strokes",
            json={
                "page_number": 1,
                "tool": "typewriter",
                "color": "#0f5c52",
                "stroke_width": 16.0,
                "opacity": 1.0,
                "points_json": [{"x": 0.5, "y": 0.5}],
                "text_content": "Ghi chú tiếng Việt",
            },
        )
        assert s2.status_code == 200
        tw_id = s2.json()["id"]

        # Update typewriter text
        upd = client.patch(f"/api/v1/ink-strokes/{tw_id}", json={"text_content": "Đã cập nhật"})
        assert upd.status_code == 200
        assert upd.json()["text_content"] == "Đã cập nhật"

        # Workspace returns both strokes
        ws = client.get(f"/api/v1/documents/{doc_id}")
        assert ws.status_code == 200
        assert len(ws.json()["ink_strokes"]) == 2

        # Delete single stroke
        d1 = client.delete(f"/api/v1/ink-strokes/{stroke_id}")
        assert d1.status_code == 200

        # Clear remaining strokes on page 1
        clr = client.delete(f"/api/v1/documents/{doc_id}/pages/1/ink-strokes")
        assert clr.status_code == 200
        assert clr.json()["deleted_count"] == 1

        ws_after = client.get(f"/api/v1/documents/{doc_id}")
        assert ws_after.json()["ink_strokes"] == []
    finally:
        client.delete(f"/api/v1/documents/{doc_id}")


def test_compute_deck_progress_empty_and_srs_formula():
    from datetime import datetime, timedelta
    from app.models import CardStudyProgress
    from app.services.study_service import compute_deck_progress

    now = datetime(2026, 12, 8, 12, 0, 0)
    empty = compute_deck_progress([], now=now)
    assert empty["total"] == 0
    assert empty["progress_pct"] == 0
    assert empty["due"] == 0
    assert empty["last_reviewed_at"] is None

    rows = [
        None,  # new card, never reviewed -> due
        CardStudyProgress(
            card_id="c2",
            mastery_level="learning",
            last_reviewed_at=now - timedelta(hours=2),
            next_review_at=now - timedelta(minutes=5),  # due
        ),
        CardStudyProgress(
            card_id="c3",
            mastery_level="mastered",
            last_reviewed_at=now - timedelta(hours=1),
            next_review_at=now + timedelta(days=5),  # not due
        ),
        CardStudyProgress(
            card_id="c4",
            mastery_level="mastered",
            last_reviewed_at=now - timedelta(days=1),
            next_review_at=now + timedelta(days=10),  # not due
        ),
    ]
    stats = compute_deck_progress(rows, now=now)
    assert stats["total"] == 4
    assert stats["mastered"] == 2
    assert stats["learning"] == 1
    assert stats["new_count"] == 1
    assert stats["due"] == 2
    assert stats["progress_pct"] == round((2 / 4) * 100)
    assert stats["last_reviewed_at"] == now - timedelta(hours=1)


def test_apply_sm2_review_only_easy_marks_mastered():
    from datetime import datetime
    from app.models import CardStudyProgress
    from app.services.study_service import apply_sm2_review, compute_deck_progress

    now = datetime(2026, 12, 8, 12, 0, 0)
    c1 = CardStudyProgress(card_id="c1")
    c2 = CardStudyProgress(card_id="c2")

    # Again, Hard, and even repeated Good keep mastery_level as "learning"
    apply_sm2_review(c1, "again", now=now)
    assert c1.mastery_level == "learning"
    apply_sm2_review(c1, "hard", now=now)
    assert c1.mastery_level == "learning"
    for _ in range(4):
        apply_sm2_review(c1, "good", now=now)
        assert c1.mastery_level == "learning"

    apply_sm2_review(c2, "good", now=now)
    assert compute_deck_progress([c1, c2], now=now)["progress_pct"] == 0

    # Clicking Easy marks a card mastered; deck reaches 100% only when all cards are Easy
    apply_sm2_review(c1, "easy", now=now)
    assert c1.mastery_level == "mastered"
    assert compute_deck_progress([c1, c2], now=now)["progress_pct"] == 50

    apply_sm2_review(c2, "easy", now=now)
    assert c2.mastery_level == "mastered"
    assert compute_deck_progress([c1, c2], now=now)["progress_pct"] == 100


def test_study_overview_recent_decks_and_srs_progress(monkeypatch, tmp_path):
    from app.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "storage_mode", "local")
    monkeypatch.setattr(settings, "local_storage_dir", str(tmp_path))

    # 1. Create folder + vocab file with 2 cards + an empty vocab file
    f_res = client.post("/api/v1/vocab/folders", json={"name": "Overview Test Folder"})
    assert f_res.status_code == 200
    folder_id = f_res.json()["id"]

    doc_id = None
    try:
        vf1 = client.post(f"/api/v1/vocab/folders/{folder_id}/files", json={"name": "Unit 1"}).json()["file"]
        vf2 = client.post(f"/api/v1/vocab/folders/{folder_id}/files", json={"name": "Empty Unit"}).json()["file"]
        vf1_id = vf1["id"]
        vf2_id = vf2["id"]

        c1 = client.post(
            f"/api/v1/vocab/files/{vf1_id}/cards",
            json={"term": "ubiquitous", "definition": "có mặt khắp nơi"},
        ).json()["card"]["id"]
        c2 = client.post(
            f"/api/v1/vocab/files/{vf1_id}/cards",
            json={"term": "ephemeral", "definition": "ngắn ngủi"},
        ).json()["card"]["id"]

        # Unopened vocab file should NOT be in recent_decks yet, and empty file has 0%
        ov0 = client.get("/api/v1/study/overview")
        assert ov0.status_code == 200
        body0 = ov0.json()
        recent_ids_0 = [d["id"] for d in body0["recent_decks"]]
        assert vf1_id not in recent_ids_0
        assert vf2_id not in recent_ids_0

        folder_map = {f["id"]: f for f in body0["folders"]}
        files_map = {vf["id"]: vf for vf in folder_map[folder_id]["files"]}
        assert files_map[vf1_id]["progress_pct"] == 0
        assert files_map[vf1_id]["card_count"] == 2
        assert files_map[vf2_id]["progress_pct"] == 0
        assert files_map[vf2_id]["card_count"] == 0

        # 2. Open vf1 for study & review cards: c1 -> easy (mastered), c2 -> hard (learning)
        assert client.get(f"/api/v1/vocab/files/{vf1_id}/study-cards").status_code == 200
        assert client.post(f"/api/v1/study/cards/{c1}/review", json={"rating": "easy"}).status_code == 200
        assert client.post(f"/api/v1/study/cards/{c2}/review", json={"rating": "hard"}).status_code == 200

        ov1 = client.get("/api/v1/study/overview").json()
        assert len(ov1["recent_decks"]) >= 1
        top1 = ov1["recent_decks"][0]
        assert top1["kind"] == "vocab_file"
        assert top1["id"] == vf1_id
        assert top1["last_opened_at"] is not None
        assert top1["mastered_count"] == 1
        assert top1["learning_count"] == 1
        assert top1["progress_pct"] == 50

        # 3. Upload a PDF with 1 manual card & open it for study (>1s later for MySQL DATETIME precision)
        import time
        time.sleep(1.1)
        up = client.post(
            "/api/v1/documents/upload",
            files={"file": ("overview-doc.pdf", b"%PDF-1.4\n%overview-doc\n", "application/pdf")},
            data={"total_pages": "1", "has_text_layer": "true", "auto_ocr": "false"},
        )
        assert up.status_code == 200
        doc_id = up.json()["document"]["id"]
        assert client.post(
            f"/api/v1/documents/{doc_id}/flashcards",
            json={"term": "resilient", "definition": "kiên cường"},
        ).status_code == 200
        assert client.get(f"/api/v1/documents/{doc_id}/study-cards").status_code == 200

        ov2 = client.get("/api/v1/study/overview").json()
        assert len(ov2["recent_decks"]) <= 4
        assert ov2["recent_decks"][0]["kind"] == "doc"
        assert ov2["recent_decks"][0]["id"] == doc_id
    finally:
        client.delete(f"/api/v1/vocab/folders/{folder_id}")
        if doc_id:
            client.delete(f"/api/v1/documents/{doc_id}")


def test_auth_service_password_and_jwt():
    import pytest
    from app.services.auth_service import (
        create_access_token,
        decode_access_token,
        hash_password,
        verify_password,
    )

    h = hash_password("Secret123!")
    assert h.startswith("scrypt$")
    assert verify_password("Secret123!", h) is True
    assert verify_password("WrongPass!", h) is False

    token = create_access_token("u-123", "alice@example.com", secret_key="unit-secret", expires_hours=1)
    decoded = decode_access_token(token, secret_key="unit-secret")
    assert decoded["sub"] == "u-123"
    assert decoded["email"] == "alice@example.com"

    with pytest.raises(ValueError):
        decode_access_token(token + "tamper", secret_key="unit-secret")

    expired = create_access_token("u-123", "alice@example.com", secret_key="unit-secret", expires_hours=-1)
    with pytest.raises(ValueError):
        decode_access_token(expired, secret_key="unit-secret")


def test_auth_register_login_google_and_cross_user_isolation(monkeypatch, tmp_path):
    from app.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "storage_mode", "local")
    monkeypatch.setattr(settings, "local_storage_dir", str(tmp_path))

    anon = TestClient(app)
    assert anon.get("/api/v1/documents").status_code == 401
    assert anon.get("/api/v1/study/overview").status_code == 401
    assert anon.get("/api/v1/auth/config").status_code == 200

    uid_a = uuid.uuid4().hex[:8]
    uid_b = uuid.uuid4().hex[:8]
    email_a = f"alice_{uid_a}@example.com"
    email_b = f"bob_{uid_b}@example.com"

    # Register User A + reject duplicate + reject bad password
    reg_a = anon.post(
        "/api/v1/auth/register",
        json={"email": email_a, "password": "passwordA1", "display_name": "Alice"},
    )
    assert reg_a.status_code == 200
    headers_a = {"Authorization": f"Bearer {reg_a.json()['access_token']}"}
    assert anon.post(
        "/api/v1/auth/register",
        json={"email": email_a, "password": "passwordA1", "display_name": "Alice Dup"},
    ).status_code == 409
    assert anon.post(
        "/api/v1/auth/login",
        json={"email": email_a, "password": "wrong-password"},
    ).status_code == 401
    assert anon.get("/api/v1/auth/me", headers=headers_a).json()["email"] == email_a

    # Google Sign-In: link to existing email_a -> auth_provider becomes 'both'
    async def fake_verify_google(id_token: str, expected_client_id: str):
        if id_token == "token-alice-google":
            return {"sub": f"gsub-{uid_a}", "email": email_a, "name": "Alice G", "picture": "https://img/a.png"}
        return {"sub": f"gsub-{uid_b}", "email": email_b, "name": "Bob Google", "picture": None}

    monkeypatch.setattr(auth_router, "verify_google_id_token", fake_verify_google)
    g_link = anon.post("/api/v1/auth/google", json={"id_token": "token-alice-google"})
    assert g_link.status_code == 200
    assert g_link.json()["user"]["email"] == email_a
    assert g_link.json()["user"]["auth_provider"] == "both"

    # Google Sign-In: brand new User B
    g_new = anon.post("/api/v1/auth/google", json={"id_token": "token-bob-google"})
    assert g_new.status_code == 200
    assert g_new.json()["user"]["email"] == email_b
    assert g_new.json()["user"]["auth_provider"] == "google"
    headers_b = {"Authorization": f"Bearer {g_new.json()['access_token']}"}

    # Both User A and User B upload the EXACT same PDF bytes -> both succeed independently
    shared_pdf = f"%PDF-1.4\n%shared-pdf-{uid_a}\n".encode("utf-8")
    up_a = anon.post(
        "/api/v1/documents/upload",
        headers=headers_a,
        files={"file": ("shared.pdf", shared_pdf, "application/pdf")},
        data={"total_pages": "1", "has_text_layer": "true", "auto_ocr": "false"},
    )
    up_b = anon.post(
        "/api/v1/documents/upload",
        headers=headers_b,
        files={"file": ("shared.pdf", shared_pdf, "application/pdf")},
        data={"total_pages": "1", "has_text_layer": "true", "auto_ocr": "false"},
    )
    assert up_a.status_code == 200
    assert up_b.status_code == 200
    doc_a_id = up_a.json()["document"]["id"]
    doc_b_id = up_b.json()["document"]["id"]
    assert doc_a_id != doc_b_id

    folder_a = anon.post("/api/v1/vocab/folders", headers=headers_a, json={"name": "Alice Private Folder"}).json()
    folder_a_id = folder_a["id"]
    try:
        # Cross-user isolation: User B cannot read/delete User A's doc or folder
        assert anon.get(f"/api/v1/documents/{doc_a_id}", headers=headers_b).status_code == 404
        assert anon.delete(f"/api/v1/documents/{doc_a_id}", headers=headers_b).status_code == 404
        assert anon.delete(f"/api/v1/vocab/folders/{folder_a_id}", headers=headers_b).status_code == 404
        b_folder_ids = [f["id"] for f in anon.get("/api/v1/vocab/folders", headers=headers_b).json()]
        assert folder_a_id not in b_folder_ids

        # Deleting User A's copy does NOT delete User B's PDF file on disk
        assert anon.delete(f"/api/v1/documents/{doc_a_id}", headers=headers_a).status_code == 200
        assert anon.get(f"/api/v1/documents/{doc_b_id}/file", headers=headers_b).status_code == 200
    finally:
        anon.delete(f"/api/v1/vocab/folders/{folder_a_id}", headers=headers_a)
        anon.delete(f"/api/v1/documents/{doc_b_id}", headers=headers_b)


def test_vocab_file_excel_template_export_and_import(monkeypatch, tmp_path):
    monkeypatch.setattr(main_module.settings, "storage_mode", "local")
    monkeypatch.setattr(main_module.settings, "local_storage_dir", str(tmp_path))

    # 1. Download template .xlsx with Vietnamese deck name on row 1 & headers on row 2
    tpl_res = client.get("/api/v1/vocab/excel-template", params={"deck_name": "Từ vựng IELTS"})
    assert tpl_res.status_code == 200
    assert "spreadsheetml.sheet" in tpl_res.headers["content-type"]
    wb_tpl = load_workbook(io.BytesIO(tpl_res.content))
    ws_tpl = wb_tpl.active
    assert [ws_tpl.cell(1, 1).value, ws_tpl.cell(1, 2).value] == ["Tên bộ thẻ", "Từ vựng IELTS"]
    assert [ws_tpl.cell(2, 1).value, ws_tpl.cell(2, 2).value] == ["Term", "Definition"]

    # 2. Create folder & vocab file
    folder_id = client.post("/api/v1/vocab/folders", json={"name": f"Excel-{uuid.uuid4().hex[:6]}"}).json()["id"]
    file_id = client.post(
        f"/api/v1/vocab/folders/{folder_id}/files",
        json={"name": "Từ vựng IELTS"},
    ).json()["file"]["id"]

    try:
        # 2b. Export empty template mode for the deck (includes deck name + headers, 0 data rows)
        exp_tpl = client.get(f"/api/v1/vocab/files/{file_id}/export-excel", params={"mode": "template"})
        assert exp_tpl.status_code == 200
        wb_et = load_workbook(io.BytesIO(exp_tpl.content))
        ws_et = wb_et.active
        assert [ws_et.cell(1, 1).value, ws_et.cell(1, 2).value] == ["Tên bộ thẻ", "Từ vựng IELTS"]
        assert [ws_et.cell(2, 1).value, ws_et.cell(2, 2).value] == ["Term", "Definition"]
        assert ws_et.max_row == 2

        # 3. Fill template with valid rows, blank row, incomplete row, and duplicate row
        ws_et.append(["ubiquitous", "có mặt khắp nơi"])
        ws_et.append(["", ""])
        ws_et.append(["orphan_term", ""])
        ws_et.append(["ephemeral", "ngắn ngủi, phù du"])
        ws_et.append(["Ubiquitous", "có mặt khắp nơi"])  # duplicate of row 3
        buf = io.BytesIO()
        wb_et.save(buf)

        imp = client.post(
            f"/api/v1/vocab/files/{file_id}/import-excel",
            files={
                "file": (
                    "vocab.xlsx",
                    buf.getvalue(),
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
        )
        assert imp.status_code == 200, imp.text
        imp_data = imp.json()
        assert imp_data["imported_count"] == 2
        assert imp_data["skipped_count"] == 2  # 1 incomplete + 1 duplicate
        assert imp_data["file"]["card_count"] == 2

        # 4. Export deck with_cards -> row 1 deck name, row 2 headers, row 3+ cards
        exp = client.get(f"/api/v1/vocab/files/{file_id}/export-excel", params={"mode": "with_cards"})
        assert exp.status_code == 200
        wb_exp = load_workbook(io.BytesIO(exp.content))
        ws_exp = wb_exp.active
        assert [ws_exp.cell(1, 1).value, ws_exp.cell(1, 2).value] == ["Tên bộ thẻ", "Từ vựng IELTS"]
        assert [ws_exp.cell(2, 1).value, ws_exp.cell(2, 2).value] == ["Term", "Definition"]
        exported_rows = list(ws_exp.iter_rows(min_row=3, values_only=True))
        assert [(r[0], r[1]) for r in exported_rows] == [
            ("ubiquitous", "có mặt khắp nơi"),
            ("ephemeral", "ngắn ngủi, phù du"),
        ]

        # 5. Re-importing exported file with 1 new row skips deck title + existing rows and adds only new row
        ws_exp.append(["pragmatic", "thực tế, thực dụng", None, "manual"])
        buf2 = io.BytesIO()
        wb_exp.save(buf2)
        imp2 = client.post(
            f"/api/v1/vocab/files/{file_id}/import-excel",
            files={"file": ("roundtrip.xlsx", buf2.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        assert imp2.status_code == 200
        assert imp2.json()["imported_count"] == 1
        assert imp2.json()["skipped_count"] == 2
        assert imp2.json()["file"]["card_count"] == 3

        # 6. Invalid / corrupt file returns 400
        bad = client.post(
            f"/api/v1/vocab/files/{file_id}/import-excel",
            files={"file": ("bad.xlsx", b"not-a-zip-file", "application/octet-stream")},
        )
        assert bad.status_code == 400
    finally:
        client.delete(f"/api/v1/vocab/folders/{folder_id}")


def test_per_user_gdrive_oauth_flow_and_token_encryption(monkeypatch):
    from urllib.parse import parse_qs, urlparse
    import pytest
    from app.services.auth_service import (
        create_access_token,
        create_oauth_state,
        decode_oauth_state,
        decrypt_secret,
        encrypt_secret,
    )
    from app.services.storage_service import PdfStorageService

    # 1. Secret encryption roundtrip & tamper check
    enc = encrypt_secret("refresh-token-xyz", secret_key="unit-secret")
    assert enc != "refresh-token-xyz"
    assert decrypt_secret(enc, secret_key="unit-secret") == "refresh-token-xyz"
    with pytest.raises(ValueError):
        decrypt_secret(enc + "x", secret_key="unit-secret")

    # 2. OAuth state rejects normal login JWTs
    st = create_oauth_state("u-1", "http://localhost:5173", secret_key="unit-secret")
    assert decode_oauth_state(st, secret_key="unit-secret")["sub"] == "u-1"
    normal_jwt = create_access_token("u-1", "a@b.com", secret_key="unit-secret")
    with pytest.raises(ValueError):
        decode_oauth_state(normal_jwt, secret_key="unit-secret")

    # 3. End-to-end OAuth authorize -> callback -> status -> disconnect
    monkeypatch.setattr(main_module.settings, "google_client_id", "fake-client-id")
    monkeypatch.setattr(main_module.settings, "google_client_secret", "fake-client-secret")
    monkeypatch.setattr(
        PdfStorageService,
        "exchange_oauth_code",
        lambda self, code, redirect_uri: ("access-123", "refresh-456"),
    )
    monkeypatch.setattr(
        PdfStorageService,
        "ensure_user_root_folder",
        lambda self, access_token, folder_name="DekiPdf": "drive-folder-999",
    )
    monkeypatch.setattr(
        PdfStorageService,
        "fetch_drive_user_email",
        lambda self, access_token: "learner@gmail.com",
    )
    monkeypatch.setattr(PdfStorageService, "revoke_oauth_token", lambda self, token: None)

    st0 = client.get("/api/v1/gdrive/status").json()
    assert st0["oauth_configured"] is True
    assert st0["connected"] is False

    auth_res = client.get("/api/v1/gdrive/authorize?frontend_origin=http://localhost:5173")
    assert auth_res.status_code == 200
    auth_url = auth_res.json()["auth_url"]
    qs = parse_qs(urlparse(auth_url).query)
    assert "https://www.googleapis.com/auth/drive.file" in qs["scope"][0]
    assert "https://www.googleapis.com/auth/drive.readonly" in qs["scope"][0]
    assert qs["access_type"] == ["offline"]
    state_param = qs["state"][0]

    cb = client.get(
        f"/api/v1/gdrive/callback?code=fake-code&state={state_param}",
        follow_redirects=False,
    )
    assert cb.status_code == 302
    assert cb.headers["location"] == "http://localhost:5173/settings?gdrive=connected"

    st1 = client.get("/api/v1/gdrive/status").json()
    assert st1["connected"] is True
    assert st1["drive_email"] == "learner@gmail.com"
    assert st1["root_folder_id"] == "drive-folder-999"
    assert st1["root_folder_url"] == "https://drive.google.com/drive/folders/drive-folder-999"

    disc = client.delete("/api/v1/gdrive/disconnect")
    assert disc.status_code == 200
    assert client.get("/api/v1/gdrive/status").json()["connected"] is False


def test_gdrive_picker_token_root_folder_and_import_pdfs(monkeypatch, tmp_path):
    from urllib.parse import parse_qs, urlparse
    from app.services.storage_service import PdfStorageService

    monkeypatch.setattr(main_module.settings, "google_client_id", "1234567890-abc.apps.googleusercontent.com")
    monkeypatch.setattr(main_module.settings, "google_client_secret", "fake-client-secret")
    monkeypatch.setattr(main_module.settings, "google_picker_api_key", "AIzaFakePickerKey")
    monkeypatch.setattr(main_module.settings, "local_storage_dir", str(tmp_path))

    monkeypatch.setattr(
        PdfStorageService,
        "exchange_oauth_code",
        lambda self, code, redirect_uri: ("fake-access-token", "fake-refresh-token"),
    )
    monkeypatch.setattr(
        PdfStorageService,
        "ensure_user_root_folder",
        lambda self, access_token, folder_name="DekiPdf": "drive-folder-default",
    )
    monkeypatch.setattr(
        PdfStorageService,
        "fetch_drive_user_email",
        lambda self, access_token: "picker@gmail.com",
    )
    monkeypatch.setattr(
        PdfStorageService,
        "get_fresh_access_token",
        lambda self: "fresh-picker-access-token",
    )
    monkeypatch.setattr(PdfStorageService, "revoke_oauth_token", lambda self, token: None)

    sample_pdf_bytes = f"%PDF-1.4\n%picker-test-{uuid.uuid4().hex}\n/Type /Page\n/Type /Page\n".encode("utf-8")
    sample_vocab_json = (
        '{"folder_name": "Drive Vocab Test", "file_name": "Unit Drive 1", '
        '"cards": [{"term": "alacrity", "definition": "sự nhanh nhẹn"}, '
        '{"term": "cogent", "definition": "thuyết phục"}]}'
    ).encode("utf-8")

    def fake_download_drive_file(self, drive_file_id: str):
        if drive_file_id == "drive-json-888":
            return (sample_vocab_json, "Unit Drive 1.json", "application/json")
        return (sample_pdf_bytes, "Drive Lesson.pdf", "application/pdf")

    monkeypatch.setattr(PdfStorageService, "download_drive_file", fake_download_drive_file)
    monkeypatch.setattr(
        PdfStorageService,
        "list_drive_folder_items",
        lambda self, folder_id: (
            [
                {"id": "drive-pdf-777", "name": "Drive Lesson.pdf", "mimeType": "application/pdf"},
                {"id": "drive-sub-1", "name": "Drive Vocab Test", "mimeType": "application/vnd.google-apps.folder"},
            ]
            if folder_id == "user-chosen-folder-42"
            else [{"id": "drive-json-888", "name": "Unit Drive 1.json", "mimeType": "application/json"}]
        ),
    )
    monkeypatch.setattr(
        PdfStorageService,
        "save_or_update_drive_pdf",
        lambda self, *, file_name, content: ("drive-ann-999", "https://drive.google.com/file/d/drive-ann-999/view"),
    )

    # Connect Drive first
    auth_url = client.get("/api/v1/gdrive/authorize?frontend_origin=http://localhost:5173").json()["auth_url"]
    state_param = parse_qs(urlparse(auth_url).query)["state"][0]
    assert client.get(f"/api/v1/gdrive/callback?code=ok&state={state_param}", follow_redirects=False).status_code == 302

    imported_doc_id = None
    try:
        # 1. Picker token endpoint
        pt = client.get("/api/v1/gdrive/picker-token")
        assert pt.status_code == 200
        pt_body = pt.json()
        assert pt_body["access_token"] == "fresh-picker-access-token"
        assert pt_body["developer_key"] == "AIzaFakePickerKey"
        assert pt_body["app_id"] == "1234567890"
        assert pt_body["root_folder_id"] == "drive-folder-default"

        # 2. Update root folder via Picker selection
        rf = client.patch("/api/v1/gdrive/root-folder", json={"folder_id": "user-chosen-folder-42"})
        assert rf.status_code == 200
        assert rf.json()["root_folder_id"] == "user-chosen-folder-42"
        assert rf.json()["root_folder_url"] == "https://drive.google.com/drive/folders/user-chosen-folder-42"

        # 3. Import PDF from Google Drive via Picker file_id
        imp = client.post(
            "/api/v1/gdrive/import-pdfs",
            json={"file_ids": ["drive-pdf-777"], "auto_ocr": False},
        )
        assert imp.status_code == 200
        imp_body = imp.json()
        assert imp_body["imported_count"] == 1
        assert imp_body["restored_count"] == 0
        assert len(imp_body["documents"]) == 1
        doc = imp_body["documents"][0]
        imported_doc_id = doc["id"]
        assert doc["title"] == "Drive Lesson"
        assert doc["storage_type"] == "gdrive"
        assert doc["storage_ref"] == "drive-pdf-777"

        # 4. Re-importing same PDF deduplicates cleanly
        imp2 = client.post(
            "/api/v1/gdrive/import-pdfs",
            json={"file_ids": ["drive-pdf-777"], "auto_ocr": False},
        )
        assert imp2.status_code == 200
        assert imp2.json()["imported_count"] == 0
        assert imp2.json()["restored_count"] == 1

        # 5. Sync root folder pulls BOTH PDFs and Flashcard .json decks from subfolders
        sync_res = client.post("/api/v1/gdrive/sync-root-folder?auto_ocr=false")
        assert sync_res.status_code == 200
        sync_body = sync_res.json()
        assert sync_body["restored_count"] == 1
        assert sync_body["imported_vocab_files"] == 1
        assert sync_body["imported_vocab_cards"] == 2
        assert len(sync_body["documents"]) == 1

        # Re-syncing does not duplicate flashcard cards
        sync_res_2 = client.post("/api/v1/gdrive/sync-root-folder?auto_ocr=false")
        assert sync_res_2.status_code == 200
        assert sync_res_2.json()["imported_vocab_cards"] == 0

        # 6. Save annotated PDF (with highlights + ink) to Google Drive
        ann_save = client.post(
            f"/api/v1/documents/{imported_doc_id}/save-annotated-drive",
            files={"file": ("Drive Lesson-annotated.pdf", sample_pdf_bytes, "application/pdf")},
        )
        assert ann_save.status_code == 200
        assert ann_save.json()["drive_file_id"] == "drive-ann-999"
        assert ann_save.json()["file_name"] == "Drive Lesson-annotated.pdf"
    finally:
        # Clean up synced test vocab folder
        for f in client.get("/api/v1/vocab/folders").json():
            if f["name"] == "Drive Vocab Test":
                client.delete(f"/api/v1/vocab/folders/{f['id']}")
        if imported_doc_id:
            client.delete(f"/api/v1/documents/{imported_doc_id}")
        client.delete("/api/v1/gdrive/disconnect")
