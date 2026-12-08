import io
import re
from urllib.parse import quote
from zipfile import BadZipFile

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils.exceptions import InvalidFileException

from app.schemas import ExportConfigIn, ExportDraftIn, ExportRequest

MAX_EXCEL_UPLOAD_BYTES = 5 * 1024 * 1024
MAX_EXCEL_IMPORT_ROWS = 2000

_TERM_HEADERS = {"term", "word", "vocabulary", "vocab", "english", "front", "thuật ngữ", "từ vựng", "từ mới", "mặt trước"}
_DEF_HEADERS = {"definition", "meaning", "vietnamese", "back", "translation", "định nghĩa", "nghĩa", "giải thích", "mặt sau"}


def _unescape_delimiter(value: str) -> str:
    """Convert literal escape sequences such as '\\t' or '\\n' into real characters."""
    return (
        value.replace("\\t", "\t")
        .replace("\\n", "\n")
        .replace("\\r", "\r")
    )


def detect_delimiter_conflicts(
    cards: list[ExportDraftIn],
    term_def_delim: str,
    card_delim: str,
) -> list[int]:
    """Return 1-based card indices whose term or definition contains either delimiter (BR-05)."""
    conflicts: list[int] = []
    for idx, card in enumerate(cards, start=1):
        combined = f"{card.term}\x00{card.definition}"
        if (term_def_delim and term_def_delim in combined) or (card_delim and card_delim in combined):
            conflicts.append(idx)
    return conflicts


def _sanitize_field(value: str, term_def_delim: str, card_delim: str, strategy: str) -> str:
    if strategy == "warn_only":
        return value

    if strategy == "replace":
        cleaned = value
        if term_def_delim:
            replacement = "    " if term_def_delim == "\t" else " / "
            cleaned = cleaned.replace(term_def_delim, replacement)
        if card_delim:
            replacement = " " if "\n" in card_delim else " | "
            cleaned = cleaned.replace(card_delim, replacement)
        return cleaned

    # strategy == "quote" (RFC-4180 style quoting if delimiter or quote present)
    needs_quote = (
        '"' in value
        or (term_def_delim and term_def_delim in value)
        or (card_delim and card_delim in value)
    )
    if needs_quote:
        escaped = value.replace('"', '""')
        return f'"{escaped}"'
    return value


def build_delimited_text(cards: list[ExportDraftIn], config: ExportConfigIn) -> tuple[bytes, list[int]]:
    term_delim = _unescape_delimiter(config.term_def_delimiter)
    card_delim = _unescape_delimiter(config.card_delimiter)

    conflicts = detect_delimiter_conflicts(cards, term_delim, card_delim)

    lines: list[str] = []
    if config.include_header:
        h_term = _sanitize_field("Term", term_delim, card_delim, config.escape_strategy)
        h_def = _sanitize_field("Definition", term_delim, card_delim, config.escape_strategy)
        lines.append(f"{h_term}{term_delim}{h_def}")

    for card in cards:
        term = _sanitize_field(card.term, term_delim, card_delim, config.escape_strategy)
        definition = _sanitize_field(card.definition, term_delim, card_delim, config.escape_strategy)
        lines.append(f"{term}{term_delim}{definition}")

    output_str = card_delim.join(lines)
    # UTF-8 with BOM for seamless Excel CSV opening with Vietnamese characters
    encoding = "utf-8-sig" if config.export_format == "csv" else "utf-8"
    return output_str.encode(encoding), conflicts


def build_xlsx_bytes(cards: list[ExportDraftIn], config: ExportConfigIn) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Flashcards"

    headers = ["Term", "Definition", "Page", "SourceType"]
    start_row = 1
    if config.include_header:
        ws.append(headers)
        header_fill = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
        header_font = Font(bold=True, color="FFFFFF")
        for col_idx in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(vertical="center", horizontal="left")
        start_row = 2

    for offset, card in enumerate(cards):
        row_num = start_row + offset
        ws.cell(row=row_num, column=1, value=card.term).alignment = Alignment(wrap_text=True, vertical="top")
        ws.cell(row=row_num, column=2, value=card.definition).alignment = Alignment(wrap_text=True, vertical="top")
        ws.cell(row=row_num, column=3, value=card.page_number if card.page_number is not None else "")
        ws.cell(row=row_num, column=4, value=card.source_type)

    ws.column_dimensions["A"].width = 32
    ws.column_dimensions["B"].width = 58
    ws.column_dimensions["C"].width = 10
    ws.column_dimensions["D"].width = 14

    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def safe_filename(title: str, ext: str) -> str:
    stem = re.sub(r"[^\w\s-]", "", title, flags=re.UNICODE).strip()
    stem = re.sub(r"[-\s]+", "-", stem) or "dekipdf-flashcards"
    return f"{stem[:60]}.{ext}"


def compile_export(req: ExportRequest) -> tuple[bytes, str, str, list[int]]:
    """Returns (content_bytes, media_type, content_disposition_header, conflict_indices)."""
    fmt = req.config.export_format
    filename = safe_filename(req.document_title, fmt)
    encoded_name = quote(filename)
    disposition = f"attachment; filename=\"flashcards.{fmt}\"; filename*=UTF-8''{encoded_name}"

    if fmt == "xlsx":
        data = build_xlsx_bytes(req.cards, req.config)
        media_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        return data, media_type, disposition, []

    data, conflicts = build_delimited_text(req.cards, req.config)
    media_type = "text/csv; charset=utf-8" if fmt == "csv" else "text/plain; charset=utf-8"
    return data, media_type, disposition, conflicts


def build_vocab_excel_bytes(
    deck_name: str,
    cards: list[ExportDraftIn] | None = None,
) -> bytes:
    """Build a vocab .xlsx sheet with deck name on row 1, column headers on row 2, and optional cards below."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Flashcards"

    title_fill = PatternFill(start_color="FEF3C7", end_color="FEF3C7", fill_type="solid")
    title_label_font = Font(bold=True, color="92400E")
    title_value_font = Font(bold=True, size=12, color="1E2024")
    ws.cell(row=1, column=1, value="Tên bộ thẻ").font = title_label_font
    ws.cell(row=1, column=2, value=(deck_name.strip() or "Bộ thẻ ghi nhớ")).font = title_value_font

    include_meta_cols = cards is not None
    headers = ["Term", "Definition", "Page", "SourceType"] if include_meta_cols else ["Term", "Definition"]
    for col_idx in range(1, len(headers) + 1):
        c = ws.cell(row=1, column=col_idx)
        c.fill = title_fill
        c.alignment = Alignment(vertical="center", horizontal="left")
    ws.row_dimensions[1].height = 24

    header_fill = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF")
    for col_idx, label in enumerate(headers, start=1):
        cell = ws.cell(row=2, column=col_idx, value=label)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(vertical="center", horizontal="left")
    ws.row_dimensions[2].height = 22

    if cards:
        for offset, card in enumerate(cards):
            row_num = 3 + offset
            ws.cell(row=row_num, column=1, value=card.term).alignment = Alignment(wrap_text=True, vertical="top")
            ws.cell(row=row_num, column=2, value=card.definition).alignment = Alignment(wrap_text=True, vertical="top")
            ws.cell(row=row_num, column=3, value=card.page_number if card.page_number is not None else "")
            ws.cell(row=row_num, column=4, value=card.source_type)

    ws.column_dimensions["A"].width = 32
    ws.column_dimensions["B"].width = 58
    if include_meta_cols:
        ws.column_dimensions["C"].width = 10
        ws.column_dimensions["D"].width = 14

    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def _match_header_columns(cells: list[str]) -> tuple[int, int] | None:
    lowered = [c.lower() for c in cells]
    t_idx = next((i for i, h in enumerate(lowered) if h in _TERM_HEADERS), None)
    d_idx = next((i for i, h in enumerate(lowered) if h in _DEF_HEADERS), None)
    if t_idx is not None and d_idx is not None and t_idx != d_idx:
        return t_idx, d_idx
    if lowered and (lowered[0] in _TERM_HEADERS or (len(lowered) > 1 and lowered[1] in _DEF_HEADERS)):
        return 0, 1
    return None


def parse_xlsx_cards(raw_bytes: bytes) -> tuple[list[tuple[str, str]], int]:
    """Parse (term, definition) pairs from an uploaded .xlsx file. Returns (pairs, skipped_incomplete_rows)."""
    if not raw_bytes:
        raise ValueError("File Excel rỗng.")
    if len(raw_bytes) > MAX_EXCEL_UPLOAD_BYTES:
        raise ValueError("File Excel vượt quá giới hạn 5 MB.")

    try:
        wb = load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
    except (BadZipFile, InvalidFileException, ValueError, KeyError) as exc:
        raise ValueError("File không phải định dạng Excel (.xlsx) hợp lệ.") from exc

    try:
        ws = wb.active
        if ws is None:
            raise ValueError("File Excel không có sheet dữ liệu nào.")

        non_empty_rows: list[list[str]] = []
        for raw_row in ws.iter_rows(values_only=True):
            cells = ["" if v is None else str(v).strip() for v in raw_row]
            if any(cells):
                non_empty_rows.append(cells)
                # shortcut: capped at 2000 rows per upload (+5 metadata/header rows), stream if larger needed
                if len(non_empty_rows) > MAX_EXCEL_IMPORT_ROWS + 5:
                    raise ValueError(f"Mỗi lần import tối đa {MAX_EXCEL_IMPORT_ROWS} thẻ từ vựng.")
    finally:
        wb.close()

    term_col = 0
    def_col = 1
    data_start = 0

    # Scan top 5 non-empty rows so title/metadata banners (e.g. row 1 "Tên bộ thẻ") are skipped cleanly
    for idx, cells in enumerate(non_empty_rows[:5]):
        matched = _match_header_columns(cells)
        if matched is not None:
            term_col, def_col = matched
            data_start = idx + 1
            break

    pairs: list[tuple[str, str]] = []
    skipped = 0
    for cells in non_empty_rows[data_start:]:
        term = cells[term_col] if term_col < len(cells) else ""
        definition = cells[def_col] if def_col < len(cells) else ""
        if not term or not definition:
            skipped += 1
            continue
        pairs.append((term, definition))
        if len(pairs) > MAX_EXCEL_IMPORT_ROWS:
            raise ValueError(f"Mỗi lần import tối đa {MAX_EXCEL_IMPORT_ROWS} thẻ từ vựng.")

    if not pairs:
        raise ValueError("Không tìm thấy dòng hợp lệ nào có đủ cả 2 cột Term và Definition.")
    return pairs, skipped
