"""Explain a question from a picture of it, following each user's own prompt."""
import httpx

from app.config import Settings
from app.schemas import ExplainRequest, ExplainResponse
from app.services.ai_extractor import _resolve_provider

DEFAULT_PROMPT = """Bạn là gia sư tiếng Anh cho người Việt. Người học gửi ảnh chụp một câu hỏi trong tài liệu. Hãy giải thích bằng tiếng Việt, ngắn gọn, dễ hiểu, theo thứ tự:

Đáp án: chữ cái và nội dung đáp án đúng.
Vì sao đúng: căn cứ trong câu hoặc bài đọc, quy tắc ngữ pháp hoặc nghĩa của từ.
Vì sao các đáp án khác sai: mỗi đáp án một dòng.
Từ và cấu trúc cần nhớ: từ khóa kèm nghĩa tiếng Việt.

Nếu ảnh có nhiều câu hỏi, hãy giải thích lần lượt từng câu.
Nếu không phải câu hỏi trắc nghiệm, hãy dịch và giải thích nội dung trong ảnh."""

# The app shows the answer as plain text, whatever the user's own prompt says
FIXED_RULES = """Luôn áp dụng:
- Trả lời bằng văn bản thuần, viết hoa đúng chính tả, xuống dòng cho dễ đọc. Không dùng Markdown (không **, không #, không bảng).
- Nếu ảnh mờ, bị cắt hoặc thiếu bài đọc nên không đủ căn cứ, hãy nói rõ còn thiếu gì, không đoán."""

USER_TEXT = "Giải thích nội dung trong ảnh này."


class ExplainError(Exception):
    """The AI gave no answer; the message is for the user."""


def resolve_ai(req: ExplainRequest, settings: Settings) -> tuple[str, str, str] | None:
    """(provider, api_key, model), or None when no AI that reads pictures is set up."""
    provider, api_key, model = _resolve_provider(req, settings)
    return (provider, api_key, model) if api_key else None


async def explain_image(
    image: str, prompt: str | None, ai: tuple[str, str, str], settings: Settings
) -> ExplainResponse:
    provider, api_key, model = ai
    system = f"{prompt or DEFAULT_PROMPT}\n\n{FIXED_RULES}"

    if provider == "gemini":
        mime_type, data = image.removeprefix("data:").split(";base64,")
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        headers = {"x-goog-api-key": api_key}
        body = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [
                {
                    "role": "user",
                    "parts": [{"inlineData": {"mimeType": mime_type, "data": data}}, {"text": USER_TEXT}],
                }
            ],
        }
    else:
        url = f"{settings.openai_base_url.rstrip('/')}/chat/completions"
        headers = {"Authorization": f"Bearer {api_key}"}
        body = {
            "model": model,
            "messages": [
                {"role": "system", "content": system},
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": USER_TEXT},
                        {"type": "image_url", "image_url": {"url": image}},
                    ],
                },
            ],
        }

    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(url, headers=headers, json=body)
            resp.raise_for_status()
        result = resp.json()
    except httpx.HTTPStatusError as exc:
        raise ExplainError(_status_message(exc.response)) from exc
    except httpx.TimeoutException as exc:
        raise ExplainError("AI trả lời quá lâu. Hãy thử lại hoặc khoanh vùng nhỏ hơn.") from exc
    except (httpx.HTTPError, ValueError) as exc:
        raise ExplainError("Không kết nối được tới AI. Hãy thử lại sau.") from exc

    text = _answer_text(provider, result)
    if not text:
        raise ExplainError("AI không trả về lời giải cho ảnh này. Hãy thử khoanh lại rõ hơn.")
    return ExplainResponse(text=text, ai_model=model)


def _status_message(resp: httpx.Response) -> str:
    if resp.status_code == 429:
        return "AI đang quá tải hoặc API key đã hết lượt. Hãy thử lại sau."
    try:
        detail = resp.json()["error"]["message"]
    except (ValueError, KeyError, TypeError):
        detail = resp.reason_phrase
    return f"AI báo lỗi {resp.status_code}: {detail}"


def _answer_text(provider: str, result: dict) -> str:
    try:
        if provider == "gemini":
            parts = result["candidates"][0]["content"]["parts"]
            return "".join(p.get("text", "") for p in parts if not p.get("thought")).strip()
        return (result["choices"][0]["message"]["content"] or "").strip()
    except (KeyError, IndexError, TypeError):
        return ""  # blocked by the provider's filter, or an unknown shape
