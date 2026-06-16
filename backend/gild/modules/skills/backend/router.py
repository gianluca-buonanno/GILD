"""Skills HTTP API, mounted at /api/m/skills."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from . import service

router = APIRouter()


class CreateBody(BaseModel):
    name: str
    description: str = ""
    triggers: str = ""
    body: str = ""
    tools: str = ""


class DeleteBody(BaseModel):
    slug: str


@router.get("/list")
async def list_() -> list[dict]:
    return service.list_skills()


@router.get("/get/{slug}")
async def get(slug: str) -> dict:
    return service.get_skill(slug) or {}


@router.post("/create")
async def create(body: CreateBody) -> dict:
    return service.create_skill(body.name, body.description, body.triggers, body.body, body.tools)


@router.post("/delete")
async def delete(body: DeleteBody) -> dict:
    return {"ok": service.delete_skill(body.slug)}
