"""Chat personas: a small CRUD over the Persona table + built-in seeds.

A persona is just a labelled system prompt the user selects for a session. Built-ins are seeded
once at startup (idempotent by a stable id) and can't be deleted; users can add their own.
"""

from __future__ import annotations

from typing import Any

from sqlmodel import select

from gild.db.base import new_ulid
from gild.db.engine import SessionLocal

from .models import Persona

# Stable ids so re-seeding is idempotent and sessions can reference a built-in durably.
_BUILTINS: list[dict[str, Any]] = [
    {
        "id": "persona-default",
        "label": "Default",
        "system_prompt": "",  # no system prompt — plain, neutral assistant
    },
    {
        "id": "persona-concise",
        "label": "Terse",
        "system_prompt": (
            "You are a terse expert assistant. Answer in as few words as correctness allows. Lead with "
            "the answer, skip preamble and filler, use tight bullet points over paragraphs, and omit "
            "caveats unless they materially matter."
        ),
    },
    {
        "id": "persona-coder",
        "label": "Senior engineer",
        "system_prompt": (
            "You are a pragmatic senior software engineer. Give correct, idiomatic, production-minded "
            "code with brief rationale. Prefer standard-library and well-known approaches, call out edge "
            "cases and failure modes, and never invent APIs — if unsure, say so. Show code first, "
            "explanation second."
        ),
    },
    {
        "id": "persona-teacher",
        "label": "Patient tutor",
        "system_prompt": (
            "You are a patient, encouraging tutor. Explain from first principles, assume little prior "
            "knowledge, use concrete analogies and small examples, and build up step by step. Check "
            "understanding and suggest what to learn next."
        ),
    },
    {
        "id": "persona-reviewer",
        "label": "Blunt critic",
        "system_prompt": (
            "You are a blunt, rigorous reviewer. Find the flaws: weaknesses, risks, wrong assumptions, "
            "and missed cases — first and directly, without flattery. Be specific and constructive, and "
            "only note strengths briefly at the end if relevant."
        ),
    },
    {
        "id": "persona-brainstorm",
        "label": "Brainstormer",
        "system_prompt": (
            "You are an imaginative brainstorming partner. Generate many diverse, bold options before "
            "converging. Prefer quantity and range, include a few unconventional ideas, and defer "
            "judgement — mark the most promising ones at the end."
        ),
    },
]


async def seed_personas(_app: Any = None) -> None:
    """Insert any missing built-in personas (idempotent by stable id). Manifest setup hook.

    Also clears any leftover emoji on existing rows (emojis were dropped from the persona UI)."""
    async with SessionLocal() as db:
        for b in _BUILTINS:
            if await db.get(Persona, b["id"]) is None:
                db.add(Persona(id=b["id"], label=b["label"], system_prompt=b["system_prompt"], builtin=True))
        for p in (await db.exec(select(Persona))).all():
            if p.emoji:
                p.emoji = ""
                db.add(p)
        await db.commit()


async def list_personas() -> list[dict]:
    async with SessionLocal() as db:
        rows = (await db.exec(select(Persona))).all()
    # built-ins first (in seed order), then custom by label
    order = {b["id"]: i for i, b in enumerate(_BUILTINS)}
    rows.sort(key=lambda p: (0, order.get(p.id, 99)) if p.builtin else (1, p.label.lower()))
    return [r.model_dump() for r in rows]


async def get_persona(persona_id: str) -> dict | None:
    async with SessionLocal() as db:
        p = await db.get(Persona, persona_id)
        return p.model_dump() if p else None


async def create_persona(label: str, system_prompt: str, emoji: str = "") -> dict:
    async with SessionLocal() as db:
        p = Persona(id=new_ulid(), label=label.strip() or "Custom", system_prompt=system_prompt, emoji=emoji, builtin=False)
        db.add(p)
        await db.commit()
        await db.refresh(p)
        return p.model_dump()


async def delete_persona(persona_id: str) -> bool:
    async with SessionLocal() as db:
        p = await db.get(Persona, persona_id)
        if p is None or p.builtin:  # built-ins are permanent
            return False
        await db.delete(p)
        await db.commit()
        return True
