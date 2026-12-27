"""Create the shared demo account with sample PDFs, flashcards and study history.

    python -m app.seed_demo           create it (stops if it already exists)
    python -m app.seed_demo --reset   delete that account with all its data, then recreate it

Uses the DB and storage of the current environment. The app must have started once on that DB
(tables and export presets). Dates are relative to today, so run --reset to refresh stale data.
"""
import argparse
from datetime import date, datetime, time, timedelta
import hashlib
import textwrap
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.deps import _get_or_create_manual_deck_doc, _get_storage
from app.models import (
    AnnotationItem,
    CardStudyProgress,
    DailyStudyPlan,
    DeckStudySchedule,
    ExtractionBatch,
    FlashcardDraft,
    PdfDocument,
    PdfInkStroke,
    StudySession,
    User,
    VocabFile,
    VocabFileCard,
    VocabFolder,
    utcnow,
)
from app.services.auth_service import hash_password
from app.services.dashboard_service import (
    add_deck_to_daily_plan,
    complete_daily_synthesis,
    record_daily_card_review,
)
from app.services.study_service import apply_sm2_review

DEMO_EMAIL = "demo@dekipdf.local"
DEMO_PASSWORD = "dekipdf-demo"  # public: the login page button (AuthPage.tsx) sends it
DEMO_TZ = ZoneInfo("Asia/Ho_Chi_Minh")

PAGE_W, PAGE_H, MARGIN, FONT_SIZE, LEADING = 595, 842, 56, 12, 20
CHAR_W = FONT_SIZE * 0.6  # Courier is monospaced, so highlight boxes can be computed

Card = tuple[str, str]

# Each document: pages of paragraphs, terms that became cards, terms only flagged (to try AI extraction).
ENVIRONMENT = {
    "title": "IELTS Reading - Climate and Cities",
    "pages": [
        [
            "CLIMATE AND CITIES",
            "Cities cover a small share of the planet, yet they consume most of its energy. "
            "As urban areas expand, planners look for ways to mitigate the effects of climate change.",
            "Dense housing can reduce emissions because residents drive less. However, concrete and "
            "asphalt absorb heat during the day, which makes neighbourhoods vulnerable to extreme heat.",
            "Trees offer a sustainable remedy. A mature canopy cools the street, and green roofs "
            "help to conserve water after heavy rain.",
        ],
        [
            "ADAPTING TO CHANGE",
            "Coastal towns face a different threat. Rising seas erode the shoreline and may "
            "deplete supplies of fresh water.",
            "Some governments now build resilient infrastructure, while others restore wetlands to "
            "protect biodiversity. Critics argue that these projects are too slow.",
            "Whatever the approach, experts agree that scarcity of land will force difficult choices.",
        ],
    ],
    "cards": [
        ("mitigate", "(v) giảm thiểu, làm dịu bớt"),
        ("emissions", "(n) khí thải, sự phát thải"),
        ("vulnerable", "(adj) dễ bị tổn thương, dễ bị ảnh hưởng"),
        ("sustainable", "(adj) bền vững"),
        ("conserve", "(v) bảo tồn, tiết kiệm"),
        ("erode", "(v) xói mòn, bào mòn"),
        ("deplete", "(v) làm cạn kiệt"),
        ("biodiversity", "(n) đa dạng sinh học"),
    ],
    "flagged": ["resilient", "scarcity"],
}
SOFTWARE = {
    "title": "Software Engineering Basics",
    "pages": [
        [
            "SOFTWARE ENGINEERING BASICS",
            "Good software is easy to change. Engineers refactor code to improve its structure "
            "without changing what it does.",
            "A dependency is a piece of code that your program needs in order to run. Keep the list "
            "short, because every addition can introduce a vulnerability.",
            "Before a deployment, automated tests check for a regression, a bug that breaks a "
            "feature which used to work.",
            "When traffic grows, a scalable system adds servers. A cache reduces latency by keeping "
            "frequent results close to the user, and a load balancer spreads the requests.",
        ],
    ],
    "cards": [
        ("refactor", "(v) tái cấu trúc mã nguồn, không đổi hành vi"),
        ("dependency", "(n) thư viện/thành phần phụ thuộc"),
        ("deployment", "(n) việc triển khai phần mềm"),
        ("regression", "(n) lỗi hồi quy: tính năng cũ bị hỏng sau thay đổi"),
        ("scalable", "(adj) có khả năng mở rộng"),
        ("latency", "(n) độ trễ"),
    ],
    "flagged": ["vulnerability", "load balancer"],
}
EDUCATION: list[Card] = [
    ("curriculum", "(n) chương trình giảng dạy"),
    ("tuition", "(n) học phí"),
    ("scholarship", "(n) học bổng"),
    ("compulsory", "(adj) bắt buộc"),
    ("literacy", "(n) khả năng đọc viết"),
    ("assessment", "(n) sự đánh giá"),
]


def _layout(paragraphs: list[str]) -> list[tuple[str, int, str]]:
    """Return (line, baseline y from the page bottom, source paragraph)."""
    y, lines = PAGE_H - 80, []
    for paragraph in paragraphs:
        for line in textwrap.wrap(paragraph, 66):
            lines.append((line, y, paragraph))
            y -= LEADING
        y -= LEADING // 2
    return lines


def build_pdf(pages: list[list[str]]) -> bytes:
    """Minimal text PDF. Text must be ASCII without parentheses or backslashes."""
    kids = " ".join(f"{4 + 2 * i} 0 R" for i in range(len(pages)))
    objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        f"<< /Type /Pages /Kids [{kids}] /Count {len(pages)} >>",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
    ]
    for i, page in enumerate(pages):
        body = "\n".join(
            f"BT /F1 {FONT_SIZE} Tf {MARGIN} {y} Td ({line}) Tj ET" for line, y, _ in _layout(page)
        )
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {PAGE_W} {PAGE_H}] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {5 + 2 * i} 0 R >>"
        )
        objects.append(f"<< /Length {len(body)} >>\nstream\n{body}\nendstream")

    out, offsets = "%PDF-1.4\n", []
    for number, obj in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n{obj}\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n"
    out += "".join(f"{offset:010d} 00000 n \n" for offset in offsets)
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n"
    return out.encode("ascii")


def _locate(pages: list[list[str]], term: str) -> tuple[int, dict[str, float], str]:
    for page_number, page in enumerate(pages, start=1):
        for line, y, paragraph in _layout(page):
            col = line.find(term)
            if col >= 0:
                rect = {
                    "x": (MARGIN + col * CHAR_W) / PAGE_W,
                    "y": (PAGE_H - y - 11) / PAGE_H,
                    "width": len(term) * CHAR_W / PAGE_W,
                    "height": 15 / PAGE_H,
                }
                return page_number, rect, paragraph
    raise ValueError(f"'{term}' is not on a single line of the sample PDF")


def _add_document(db: Session, user: User, data: dict, created: datetime) -> tuple[PdfDocument, list[FlashcardDraft]]:
    pages = data["pages"]
    content = build_pdf(pages)
    file_hash = hashlib.sha256(content).hexdigest()
    file_name = f"{data['title']}.pdf"
    storage_type, storage_ref = _get_storage(user).save_pdf(
        file_hash=f"{user.id[:8]}_{file_hash}", file_name=file_name, content=content
    )
    doc = PdfDocument(
        user_id=user.id,
        file_hash=file_hash,
        file_name=file_name,
        title=data["title"],
        file_size_bytes=len(content),
        total_pages=len(pages),
        storage_type=storage_type,
        storage_ref=storage_ref,
        last_export_preset_id="preset-quizlet-tab",
        created_at=created,
        last_opened_at=created,
    )
    db.add(doc)
    db.flush()
    batch = ExtractionBatch(
        document_id=doc.id,
        ai_model="demo-seed",
        flagged_count=len(data["cards"]),
        status="completed",
        created_at=created,
        completed_at=created,
    )
    db.add(batch)
    db.flush()

    def highlight(term: str, flagged: bool) -> AnnotationItem:
        page_number, rect, paragraph = _locate(pages, term)
        ann = AnnotationItem(
            document_id=doc.id,
            page_number=page_number,
            item_type="highlight",
            selected_text=term,
            context_text=paragraph,
            anchor_json={"rects": [rect], "notePosition": {"x": rect["x"], "y": rect["y"]}},
            color="amber",
            is_flagged=flagged,
            last_extracted_at=None if flagged else created,
            created_at=created,
        )
        db.add(ann)
        db.flush()
        return ann

    drafts = []
    for order, (term, definition) in enumerate(data["cards"], start=1):
        ann = highlight(term, flagged=False)
        drafts.append(
            FlashcardDraft(
                document_id=doc.id,
                batch_id=batch.id,
                annotation_id=ann.id,
                term=term,
                definition=definition,
                page_number=ann.page_number,
                source_type="highlight",
                sort_order=order,
                created_at=created,
            )
        )
    for term in data["flagged"]:
        highlight(term, flagged=True)

    db.add_all(drafts)
    db.add(
        AnnotationItem(
            document_id=doc.id,
            page_number=1,
            item_type="note",
            user_input="Ghi chú mẫu: đọc lướt tiêu đề và câu đầu mỗi đoạn trước.",
            anchor_json={"rects": [], "notePosition": {"x": 0.9, "y": 0.08}},
            color="violet",
            created_at=created,
        )
    )
    title_y = (PAGE_H - (PAGE_H - 80) + 6) / PAGE_H
    title_end = (MARGIN + len(pages[0][0]) * CHAR_W) / PAGE_W
    db.add(
        PdfInkStroke(
            document_id=doc.id,
            page_number=1,
            tool="pencil",
            color="#dc2626",
            points_json=[{"x": MARGIN / PAGE_W, "y": title_y}, {"x": title_end, "y": title_y}],
            created_at=created,
        )
    )
    db.flush()
    return doc, drafts


def _add_deck(
    db: Session, folder: VocabFolder, doc: PdfDocument, name: str, drafts: list[FlashcardDraft], created: datetime
) -> VocabFile:
    deck = VocabFile(folder_id=folder.id, document_id=doc.id, name=name, created_at=created, updated_at=created)
    db.add(deck)
    db.flush()
    db.add_all(
        VocabFileCard(vocab_file_id=deck.id, card_id=d.id, sort_order=i, added_at=created)
        for i, d in enumerate(drafts, start=1)
    )
    db.flush()
    return deck


def _study_day(db: Session, user: User, deck: VocabFile, drafts: list[FlashcardDraft], day: date) -> None:
    """Replay one finished study day through the real services, then backdate the timestamps."""
    at = datetime.combine(day, time(20, 0), DEMO_TZ).astimezone(ZoneInfo("UTC")).replace(tzinfo=None)
    add_deck_to_daily_plan(db, user.id, day, deck.id)
    for index, card in enumerate(drafts):
        progress = db.get(CardStudyProgress, card.id)
        if progress is None:
            progress = CardStudyProgress(card_id=card.id)
            db.add(progress)
        # Every third card is forgotten once, so the data has lapses and not only perfect answers.
        for rating in ("again", "easy") if index % 3 == 0 else ("easy",):
            record_daily_card_review(db, user.id, day, deck.id, card.id, rating, commit=False)
            apply_sm2_review(progress, rating, now=at)
    db.commit()
    complete_daily_synthesis(db, user.id, day)

    plan = db.query(DailyStudyPlan).filter_by(user_id=user.id, study_date=day).one()
    plan.checked_in_at = plan.synthesis_completed_at = at
    db.query(DeckStudySchedule).filter_by(vocab_file_id=deck.id, scheduled_date=day, status="completed").update(
        {"completed_at": at}
    )
    db.add(
        StudySession(
            user_id=user.id,
            document_id=deck.document_id,
            mode="flip",
            total_cards=len(drafts),
            known_count=sum(1 for i in range(len(drafts)) if i % 3),
            started_at=at - timedelta(minutes=10),
            completed_at=at,
        )
    )
    db.commit()


def _delete_demo_user(db: Session, user: User) -> None:
    storage = _get_storage(user)
    for doc in db.query(PdfDocument).filter_by(user_id=user.id):
        if doc.storage_ref != "manual":
            storage.delete_pdf(
                file_hash=f"{user.id[:8]}_{doc.file_hash}",
                storage_type=doc.storage_type,
                storage_ref=doc.storage_ref,
                owns_drive_file=doc.owns_drive_file,
            )
    for folder in db.query(VocabFolder).filter_by(user_id=user.id):
        for deck in folder.files:
            storage.delete_vocab_file_storage(deck.id, deck.drive_file_id)
        storage.delete_drive_folder(folder.drive_folder_id)
    db.delete(user)
    db.commit()


def seed_demo(db: Session, today: date, *, reset: bool = False) -> User:
    existing = db.query(User).filter_by(email=DEMO_EMAIL).first()
    if existing:
        if not reset:
            raise SystemExit(f"{DEMO_EMAIL} already exists. Run with --reset to delete and recreate it.")
        _delete_demo_user(db, existing)

    created = utcnow() - timedelta(days=5)
    user = User(
        email=DEMO_EMAIL, password_hash=hash_password(DEMO_PASSWORD), display_name="Tài khoản Demo", created_at=created
    )
    db.add(user)
    db.flush()

    env_doc, env_drafts = _add_document(db, user, ENVIRONMENT, created)
    sw_doc, sw_drafts = _add_document(db, user, SOFTWARE, created)
    manual_doc = _get_or_create_manual_deck_doc(db, user.id)
    edu_drafts = [
        FlashcardDraft(
            document_id=manual_doc.id, term=term, definition=definition, source_type="manual", sort_order=i,
            created_at=created,
        )
        for i, (term, definition) in enumerate(EDUCATION, start=1)
    ]
    db.add_all(edu_drafts)
    db.flush()

    ielts = VocabFolder(user_id=user.id, name="IELTS Vocabulary", description="Từ vựng theo chủ đề", created_at=created)
    tech = VocabFolder(user_id=user.id, name="Tiếng Anh chuyên ngành IT", created_at=created)
    db.add_all([ielts, tech])
    db.flush()
    env_deck = _add_deck(db, ielts, env_doc, "Environment", env_drafts, created)
    sw_deck = _add_deck(db, tech, sw_doc, "Software Engineering", sw_drafts, created)
    _add_deck(db, ielts, manual_doc, "Education", edu_drafts, created)  # never studied
    db.commit()

    # Intervals are 1 then 3 days: Environment is due today, Software Engineering in two days, streak is 4.
    for deck, drafts, days_ago in (
        (env_deck, env_drafts, 4),
        (env_deck, env_drafts, 3),
        (sw_deck, sw_drafts, 2),
        (sw_deck, sw_drafts, 1),
    ):
        _study_day(db, user, deck, drafts, today - timedelta(days=days_ago))
    return user


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--reset", action="store_true", help="delete the demo account and recreate it")
    args = parser.parse_args()
    with SessionLocal() as session:
        print(f"Database: {session.get_bind().url.render_as_string(hide_password=True)}")
        seed_demo(session, datetime.now(DEMO_TZ).date(), reset=args.reset)
        print(f"Demo account ready: {DEMO_EMAIL} / {DEMO_PASSWORD}")
