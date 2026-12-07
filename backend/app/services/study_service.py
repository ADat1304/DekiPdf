from datetime import datetime, timedelta
import re
from typing import Literal, TypedDict

import httpx

from app.models import CardStudyProgress, utcnow

StudyRating = Literal["again", "hard", "good", "easy"]


class DeckProgressMetrics(TypedDict):
    total: int
    mastered: int
    learning: int
    new_count: int
    due: int
    progress_pct: int
    last_reviewed_at: datetime | None


def compute_deck_progress(
    progress_list: list[CardStudyProgress | None],
    now: datetime | None = None,
) -> DeckProgressMetrics:
    """Compute SRS mastery progress metrics for a deck's active cards."""
    current_time = now or utcnow()
    total = len(progress_list)
    if total == 0:
        return {
            "total": 0,
            "mastered": 0,
            "learning": 0,
            "new_count": 0,
            "due": 0,
            "progress_pct": 0,
            "last_reviewed_at": None,
        }

    mastered = 0
    learning = 0
    new_count = 0
    due = 0
    last_reviewed: datetime | None = None

    for prog in progress_list:
        level = prog.mastery_level if prog else "new"
        if level == "mastered":
            mastered += 1
        elif level == "learning":
            learning += 1
        else:
            new_count += 1

        next_rev = prog.next_review_at if prog else None
        if next_rev is None or next_rev <= current_time:
            due += 1

        if prog and prog.last_reviewed_at is not None:
            if last_reviewed is None or prog.last_reviewed_at > last_reviewed:
                last_reviewed = prog.last_reviewed_at

    raw_pct = round(((mastered * 1.0 + learning * 0.5) / total) * 100)
    progress_pct = max(0, min(100, raw_pct))

    return {
        "total": total,
        "mastered": mastered,
        "learning": learning,
        "new_count": new_count,
        "due": due,
        "progress_pct": progress_pct,
        "last_reviewed_at": last_reviewed,
    }

SINGLE_WORD_RE = re.compile(r"^[A-Za-z][A-Za-z'-]{0,40}$")
_PRONUNCIATION_CACHE: dict[str, dict[str, str | None]] = {}


def apply_sm2_review(progress: CardStudyProgress, rating: StudyRating, now: datetime | None = None) -> CardStudyProgress:
    """Apply SM-2 spaced repetition algorithm to a card's study progress."""
    current_time = now or utcnow()
    ef = float(progress.ease_factor or 2.5)
    reps = int(progress.repetitions or 0)
    interval = int(progress.interval_days or 0)
    lapses = int(progress.lapses or 0)

    if rating == "again":
        reps = 0
        interval = 0
        lapses += 1
        ef = max(1.3, round(ef - 0.2, 2))
        mastery = "learning"
        next_review = current_time + timedelta(minutes=10)
    elif rating == "hard":
        interval = 1 if reps == 0 else max(1, round(interval * 1.2))
        reps += 1
        ef = max(1.3, round(ef - 0.15, 2))
        mastery = "learning"
        next_review = current_time + timedelta(days=interval)
    elif rating == "good":
        if reps == 0:
            interval = 1
        elif reps == 1:
            interval = 3
        else:
            interval = max(1, round(interval * ef))
        reps += 1
        mastery = "mastered" if interval >= 7 else "learning"
        next_review = current_time + timedelta(days=interval)
    else:  # rating == "easy"
        if reps == 0:
            interval = 4
        else:
            interval = max(4, round(interval * ef * 1.3))
        reps += 1
        ef = min(3.0, round(ef + 0.15, 2))
        mastery = "mastered"
        next_review = current_time + timedelta(days=interval)

    progress.ease_factor = ef
    progress.interval_days = interval
    progress.repetitions = reps
    progress.lapses = lapses
    progress.mastery_level = mastery
    progress.last_reviewed_at = current_time
    progress.next_review_at = next_review
    return progress


async def lookup_pronunciation(term: str) -> dict[str, str | None]:
    """Fetch dictionary-grade IPA and UK/US human MP3 audio URLs via Free Dictionary API."""
    cleaned = term.strip().strip(".,!?;:\"'()[]{}")
    cache_key = cleaned.lower()
    if cache_key in _PRONUNCIATION_CACHE:
        return _PRONUNCIATION_CACHE[cache_key]

    empty_result: dict[str, str | None] = {
        "term": cleaned,
        "ipa_uk": None,
        "ipa_us": None,
        "audio_uk": None,
        "audio_us": None,
        "source": "browser_tts",
    }

    if not SINGLE_WORD_RE.match(cleaned):
        return empty_result

    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            resp = await client.get(f"https://api.dictionaryapi.dev/api/v2/entries/en/{cache_key}")
            if resp.status_code != 200:
                _cache_put(cache_key, empty_result)
                return empty_result
            entries = resp.json()
    except Exception:
        return empty_result

    if not isinstance(entries, list) or not entries:
        return empty_result

    ipa_uk: str | None = None
    ipa_us: str | None = None
    ipa_any: str | None = None
    audio_uk: str | None = None
    audio_us: str | None = None
    audio_any: str | None = None

    for entry in entries:
        if not isinstance(entry, dict):
            continue
        if not ipa_any and entry.get("phonetic"):
            ipa_any = str(entry["phonetic"])
        for ph in entry.get("phonetics", []) or []:
            if not isinstance(ph, dict):
                continue
            text = str(ph.get("text") or "").strip() or None
            audio = str(ph.get("audio") or "").strip() or None
            if text and not ipa_any:
                ipa_any = text
            if audio:
                if audio.startswith("//"):
                    audio = f"https:{audio}"
                if not audio_any:
                    audio_any = audio
                lower_audio = audio.lower()
                if "-uk." in lower_audio or "_gb_" in lower_audio:
                    audio_uk = audio_uk or audio
                    if text:
                        ipa_uk = ipa_uk or text
                elif "-us." in lower_audio or "_us_" in lower_audio:
                    audio_us = audio_us or audio
                    if text:
                        ipa_us = ipa_us or text

    result: dict[str, str | None] = {
        "term": cleaned,
        "ipa_uk": ipa_uk or ipa_any,
        "ipa_us": ipa_us or ipa_any,
        "audio_uk": audio_uk or audio_any,
        "audio_us": audio_us or audio_any,
        "source": "dictionaryapi" if (audio_uk or audio_us or audio_any) else "browser_tts",
    }
    _cache_put(cache_key, result)
    return result


def _cache_put(key: str, value: dict[str, str | None]) -> None:
    if len(_PRONUNCIATION_CACHE) >= 500:
        _PRONUNCIATION_CACHE.pop(next(iter(_PRONUNCIATION_CACHE)))
    _PRONUNCIATION_CACHE[key] = value
