from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_current_user, settings
from app.models import User
from app.schemas import ExplainPromptIn, ExplainPromptOut, ExplainRequest, ExplainResponse
from app.services.ai_explainer import DEFAULT_PROMPT, ExplainError, explain_image, resolve_ai
from app.services.rate_limit_service import consume_daily_quota

router = APIRouter()


@router.post("/api/v1/ai/explain", response_model=ExplainResponse)
async def explain(
    payload: ExplainRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ExplainResponse:
    ai = resolve_ai(payload, settings)
    if ai is None:
        raise HTTPException(
            status_code=400,
            detail="Cần Gemini hoặc OpenAI để đọc ảnh. Vào Cài đặt > AI để chọn provider và nhập API key.",
        )

    prompt = current_user.explain_prompt
    if not (payload.api_key or "").strip():
        limit = settings.daily_ai_explain_limit
        consume_daily_quota(
            db,
            current_user.id,
            "ai_explain",
            limit,
            detail=(
                f"Bạn đã dùng hết {limit} lượt hỏi AI miễn phí hôm nay. "
                "Bạn có thể nhập API key cá nhân trong Cài đặt."
            ),
        )
    db.commit()  # gives the connection back while the AI is working

    try:
        return await explain_image(payload.image, prompt, ai, settings)
    except ExplainError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


def _prompt_out(user: User) -> ExplainPromptOut:
    return ExplainPromptOut(prompt=user.explain_prompt or DEFAULT_PROMPT, default_prompt=DEFAULT_PROMPT)


@router.get("/api/v1/ai/explain-prompt", response_model=ExplainPromptOut)
def get_explain_prompt(current_user: User = Depends(get_current_user)) -> ExplainPromptOut:
    return _prompt_out(current_user)


@router.put("/api/v1/ai/explain-prompt", response_model=ExplainPromptOut)
def update_explain_prompt(
    payload: ExplainPromptIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ExplainPromptOut:
    prompt = payload.prompt.strip()
    # Null follows the default, also when a later version improves it
    current_user.explain_prompt = None if prompt in ("", DEFAULT_PROMPT) else prompt
    db.commit()
    return _prompt_out(current_user)
