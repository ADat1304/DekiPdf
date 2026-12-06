import io
import re
from urllib.parse import quote

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill

from app.schemas import ExportConfigIn, ExportDraftIn, ExportRequest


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
