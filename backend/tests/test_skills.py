"""Skills store: CRUD + relevance matching."""

from __future__ import annotations

from gild.modules.skills.backend import service


def test_skill_crud_and_find():
    s = service.create_skill(
        name="Summarize a file",
        description="Summarize a workspace file",
        triggers="summarize, file",
        body="1. fs.read the file\n2. Produce a concise summary",
    )
    assert s["slug"]
    assert "Summarize a file" in [x["name"] for x in service.list_skills()]

    relevant = [x["slug"] for x in service.find_relevant("please summarize my notes file")]
    assert s["slug"] in relevant

    got = service.get_skill(s["slug"])
    assert got and "fs.read" in got["body"]

    assert service.delete_skill(s["slug"]) is True
    assert service.get_skill(s["slug"]) is None
