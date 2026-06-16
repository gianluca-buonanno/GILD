"""Documents: edits snapshot a version; revert restores prior content."""

from __future__ import annotations

from gild.db.migrate import init_db
from gild.modules.documents.backend import service


async def test_document_versioning_and_revert():
    await init_db()

    d = await service.create_document("Notes", "markdown", "hello")
    assert d["content"] == "hello"

    d2 = await service.update_document(d["id"], content="hello world")
    assert d2["content"] == "hello world"

    versions = await service.list_versions(d["id"])
    assert len(versions) == 1  # the prior "hello" was snapshotted

    reverted = await service.revert_document(d["id"], versions[0]["id"])
    assert reverted["content"] == "hello"

    await service.delete_document(d["id"])
    assert await service.get_document(d["id"]) is None
    assert await service.list_versions(d["id"]) == []
