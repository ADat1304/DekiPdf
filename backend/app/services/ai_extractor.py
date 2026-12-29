import json
import re
import uuid
from typing import Any

import httpx

from app.config import Settings
from app.schemas import (
    ExplainRequest,
    ExtractionRequest,
    ExtractionResponse,
    FlaggedAnnotationIn,
    FlashcardDraftItemOut,
)

PROMPT_VERSION = "sprint1-v1.0"

SYSTEM_PROMPT = """You are an English learning flashcard normalizer for Vietnamese learners.
Given a PDF document title and a list of flagged items (highlights and notes) with surrounding page context, convert each item into one or more clean flashcard pairs (term, definition).

Strict rules:
1. For item_type == "highlight":
   - Keep the highlighted English word/phrase cleanly as `term` (trim extra whitespace).
   - BR-03: If `user_input` is provided and non-empty, RESPECT the learner's meaning strictly. Do NOT replace it with a different unrelated meaning; only clean up formatting/typos concisely.
   - If `user_input` is empty, infer a concise Vietnamese meaning (and part of speech if helpful) from `context_text`.
2. For item_type == "note":
   - Extract or normalize the grammar structure, collocation, or study tip into `term` (front of card) and a clear Vietnamese explanation + short example (using `context_text` if the note is abbreviated) into `definition` (back of card).
3. Always return valid JSON matching:
   {"cards": [{"annotation_id": "...", "term": "...", "definition": "..."}]}
   Preserve the exact `annotation_id` for every generated card.
"""


def _clean_whitespace(text: str | None) -> str:
    if not text:
        return ""
    return re.sub(r"\s+", " ", text).strip()


def _extract_heuristic_card(item: FlaggedAnnotationIn) -> FlashcardDraftItemOut:
    """Deterministic local normalizer when no LLM API key is configured."""
    selected = _clean_whitespace(item.selected_text)
    user_input = _clean_whitespace(item.user_input)
    context = _clean_whitespace(item.context_text)

    if item.item_type == "highlight":
        term = selected or user_input or f"Highlight (Trang {item.page_number})"
        if user_input:
            definition = user_input
        elif context:
            definition = f"[Cần bổ sung nghĩa] Ngữ cảnh: \"{context[:180]}{'...' if len(context) > 180 else ''}\""
        else:
            definition = "[Cần bổ sung nghĩa tiếng Việt]"
        return FlashcardDraftItemOut(
            annotation_id=item.id,
            term=term,
            definition=definition,
            page_number=item.page_number,
            source_type=item.item_type,
        )

    # item_type == "note": support patterns like "Structure: explanation", "A -> B", "A = B"
    term = ""
    definition = ""
    if user_input:
        for sep in ("->", "=>", ":", " = ", " - "):
            if sep in user_input:
                left, right = user_input.split(sep, 1)
                if left.strip() and right.strip():
                    term = left.strip()
                    definition = right.strip()
                    break

    if not term:
        term = selected or (user_input[:60] + ("..." if len(user_input) > 60 else "")) or f"Lưu ý trang {item.page_number}"
        definition = user_input or (f"Ngữ cảnh: {context[:180]}" if context else "[Ghi chú chưa có nội dung]")
    elif selected and selected.lower() not in term.lower() and selected.lower() not in definition.lower():
        definition = f"{definition} (Ví dụ: \"{selected}\")"

    if context and len(definition) < 120 and selected and "Ví dụ" not in definition:
        definition = f"{definition}\nNgữ cảnh: {context[:140]}{'...' if len(context) > 140 else ''}"

    return FlashcardDraftItemOut(
        annotation_id=item.id,
        term=term,
        definition=definition,
        page_number=item.page_number,
        source_type=item.item_type,
    )


def _build_user_payload(req: ExtractionRequest) -> str:
    payload = {
        "document_title": req.document_title,
        "items": [
            {
                "annotation_id": item.id,
                "page_number": item.page_number,
                "item_type": item.item_type,
                "selected_text": item.selected_text or "",
                "user_input": item.user_input or "",
                "context_text": item.context_text or "",
            }
            for item in req.items
        ],
    }
    return json.dumps(payload, ensure_ascii=False, indent=2)


def _parse_ai_cards(raw_json: str, items: list[FlaggedAnnotationIn]) -> list[FlashcardDraftItemOut]:
    data: Any = json.loads(raw_json)
    cards_raw = data.get("cards") if isinstance(data, dict) else data
    if not isinstance(cards_raw, list):
        raise ValueError("AI response JSON does not contain a 'cards' list.")

    item_map = {item.id: item for item in items}
    drafts: list[FlashcardDraftItemOut] = []
    seen_ids: set[str] = set()

    for entry in cards_raw:
        if not isinstance(entry, dict):
            continue
        ann_id = str(entry.get("annotation_id", "")).strip()
        src = item_map.get(ann_id)
        if not src:
            continue
        term = _clean_whitespace(str(entry.get("term", "")))
        definition = str(entry.get("definition", "")).strip()
        if not term or not definition:
            continue

        # BR-03 safety guard: if highlight has user_input and AI returned empty, fallback
        if src.item_type == "highlight" and _clean_whitespace(src.user_input) and not definition:
            definition = _clean_whitespace(src.user_input)

        drafts.append(
            FlashcardDraftItemOut(
                annotation_id=ann_id,
                term=term,
                definition=definition,
                page_number=src.page_number,
                source_type=src.item_type,
            )
        )
        seen_ids.add(ann_id)

    # Guarantee every flagged item produces at least one draft (partial fallback if AI omitted any)
    for item in items:
        if item.id not in seen_ids:
            drafts.append(_extract_heuristic_card(item))

    return drafts


async def _call_openai(
    req: ExtractionRequest,
    api_key: str,
    model: str,
    base_url: str,
) -> list[FlashcardDraftItemOut]:
    url = f"{base_url.rstrip('/')}/chat/completions"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    body = {
        "model": model,
        "temperature": 0.2,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": _build_user_payload(req)},
        ],
    }
    async with httpx.AsyncClient(timeout=45.0) as client:
        resp = await client.post(url, headers=headers, json=body)
        resp.raise_for_status()
        result = resp.json()
    content = result["choices"][0]["message"]["content"]
    return _parse_ai_cards(content, req.items)


async def _call_gemini(
    req: ExtractionRequest,
    api_key: str,
    model: str,
) -> list[FlashcardDraftItemOut]:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    headers = {
        "x-goog-api-key": api_key,
        "Content-Type": "application/json",
    }
    body = {
        "systemInstruction": {"parts": [{"text": SYSTEM_PROMPT}]},
        "contents": [{"role": "user", "parts": [{"text": _build_user_payload(req)}]}],
        "generationConfig": {
            "temperature": 0.2,
            "responseMimeType": "application/json",
        },
    }
    async with httpx.AsyncClient(timeout=45.0) as client:
        resp = await client.post(url, headers=headers, json=body)
        resp.raise_for_status()
        result = resp.json()
    content = result["candidates"][0]["content"]["parts"][0]["text"]
    return _parse_ai_cards(content, req.items)


def _resolve_provider(req: ExtractionRequest | ExplainRequest, settings: Settings) -> tuple[str, str, str]:
    """Returns (provider, api_key, model_name)."""
    requested_provider = (req.provider or settings.ai_provider or "auto").lower()

    if requested_provider == "heuristic":
        return ("heuristic", "", "heuristic-local-v1")

    if requested_provider == "openai":
        key = (req.api_key or settings.openai_api_key).strip()
        model = req.ai_model or settings.openai_model
        return ("openai", key, model)

    if requested_provider == "gemini":
        key = (req.api_key or settings.gemini_api_key).strip()
        model = req.ai_model or settings.gemini_model
        return ("gemini", key, model)

    # auto detection
    if req.api_key and req.api_key.strip():
        key = req.api_key.strip()
        if key.startswith(("AIza", "AQ.")):
            return ("gemini", key, req.ai_model or settings.gemini_model)
        return ("openai", key, req.ai_model or settings.openai_model)

    if settings.openai_api_key.strip():
        return ("openai", settings.openai_api_key.strip(), req.ai_model or settings.openai_model)
    if settings.gemini_api_key.strip():
        return ("gemini", settings.gemini_api_key.strip(), req.ai_model or settings.gemini_model)

    return ("heuristic", "", "heuristic-local-v1")


async def extract_flagged_items(req: ExtractionRequest, settings: Settings) -> ExtractionResponse:
    batch_id = str(uuid.uuid4())
    provider, api_key, model_name = _resolve_provider(req, settings)

    if provider == "heuristic":
        drafts = [_extract_heuristic_card(item) for item in req.items]
        return ExtractionResponse(
            batch_id=batch_id,
            ai_model=model_name,
            prompt_version=PROMPT_VERSION,
            flagged_count=len(req.items),
            status="completed",
            drafts=drafts,
        )

    if not api_key:
        return ExtractionResponse(
            batch_id=batch_id,
            ai_model=model_name,
            prompt_version=PROMPT_VERSION,
            flagged_count=len(req.items),
            status="failed",
            error_message=f"Chưa cấu hình API key cho provider '{provider}'.",
            drafts=[],
        )

    try:
        if provider == "openai":
            drafts = await _call_openai(req, api_key, model_name, settings.openai_base_url)
        else:
            drafts = await _call_gemini(req, api_key, model_name)

        return ExtractionResponse(
            batch_id=batch_id,
            ai_model=model_name,
            prompt_version=PROMPT_VERSION,
            flagged_count=len(req.items),
            status="completed",
            drafts=drafts,
        )
    except httpx.HTTPStatusError as exc:
        detail = ""
        try:
            err_json = exc.response.json()
            detail = err_json.get("error", {}).get("message", "")
        except Exception:
            detail = exc.response.text[:250]
        return ExtractionResponse(
            batch_id=batch_id,
            ai_model=model_name,
            prompt_version=PROMPT_VERSION,
            flagged_count=len(req.items),
            status="failed",
            error_message=f"Lỗi gọi AI ({provider} - HTTP {exc.response.status_code}): {detail or exc.response.reason_phrase}",
            drafts=[],
        )
    except Exception as exc:
        return ExtractionResponse(
            batch_id=batch_id,
            ai_model=model_name,
            prompt_version=PROMPT_VERSION,
            flagged_count=len(req.items),
            status="failed",
            error_message=f"Lỗi gọi AI ({provider}): {exc}",
            drafts=[],
        )
