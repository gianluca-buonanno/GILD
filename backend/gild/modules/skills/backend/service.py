"""File-backed skills store (markdown + simple frontmatter under GILD_HOME/skills).

A skill is a small procedure: frontmatter (name, description, triggers, optional tools) + a
markdown body of steps. The agent finds relevant skills (keyword overlap) and reads the body.
"""

from __future__ import annotations

import re

from gild.paths import SKILLS_DIR


def _slug(name: str) -> str:
    s = re.sub(r"[^a-z0-9._-]+", "-", name.strip().lower()).strip("-")
    return s or "skill"


def _parse(md: str) -> tuple[dict, str]:
    meta: dict = {}
    body = md
    if md.startswith("---"):
        end = md.find("\n---", 3)
        if end != -1:
            for line in md[3:end].strip().splitlines():
                if ":" in line:
                    k, v = line.split(":", 1)
                    meta[k.strip()] = v.strip()
            body = md[end + 4 :].lstrip("\n")
    return meta, body


def _to_md(meta: dict, body: str) -> str:
    fm = "\n".join(f"{k}: {v}" for k, v in meta.items())
    return f"---\n{fm}\n---\n\n{body.strip()}\n"


def list_skills() -> list[dict]:
    SKILLS_DIR.mkdir(parents=True, exist_ok=True)
    out = []
    for p in sorted(SKILLS_DIR.glob("*.md")):
        meta, _ = _parse(p.read_text("utf-8", "replace"))
        out.append(
            {
                "slug": p.stem,
                "name": meta.get("name", p.stem),
                "description": meta.get("description", ""),
                "triggers": meta.get("triggers", ""),
            }
        )
    return out


def get_skill(slug: str) -> dict | None:
    p = SKILLS_DIR / f"{slug}.md"
    if not p.exists():
        return None
    meta, body = _parse(p.read_text("utf-8", "replace"))
    return {
        "slug": p.stem,
        "name": meta.get("name", p.stem),
        "description": meta.get("description", ""),
        "triggers": meta.get("triggers", ""),
        "tools": meta.get("tools", ""),
        "body": body,
    }


def create_skill(
    name: str, description: str = "", triggers: str = "", body: str = "", tools: str = ""
) -> dict:
    SKILLS_DIR.mkdir(parents=True, exist_ok=True)
    slug = _slug(name)
    meta = {"name": name, "description": description, "triggers": triggers}
    if tools:
        meta["tools"] = tools
    (SKILLS_DIR / f"{slug}.md").write_text(_to_md(meta, body), "utf-8")
    return get_skill(slug)  # type: ignore[return-value]


def delete_skill(slug: str) -> bool:
    p = SKILLS_DIR / f"{slug}.md"
    if p.exists():
        p.unlink()
        return True
    return False


def find_relevant(task: str, k: int = 3) -> list[dict]:
    task_tokens = set(re.findall(r"[a-z0-9]+", task.lower()))
    scored: list[tuple[int, dict]] = []
    for s in list_skills():
        hay = set(re.findall(r"[a-z0-9]+", f"{s['name']} {s['description']} {s['triggers']}".lower()))
        overlap = len(task_tokens & hay)
        if overlap:
            scored.append((overlap, s))
    scored.sort(key=lambda x: -x[0])
    return [s for _, s in scored[:k]]
