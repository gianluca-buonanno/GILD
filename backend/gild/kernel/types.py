"""Shared kernel types: the module manifest and its sidebar nav entry."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel


class NavItem(BaseModel):
    """How a module presents itself in the registry-driven sidebar."""

    title: str
    icon: str = "sparkles"
    route: str
    group: str = "Workspace"
    order: int = 100


@dataclass
class ModuleManifest:
    """What a feature module exposes to the kernel.

    ``router`` is mounted at ``/api/m/<id>``. ``requires`` lists other module ids that
    must load first (topo-sorted by the loader).
    """

    id: str
    title: str
    router: APIRouter
    nav: NavItem | None = None
    version: str = "0.1.0"
    requires: list[str] = field(default_factory=list)
    tools: list = field(default_factory=list)  # agent tools contributed to the registry
    setup: Any = None  # optional async callable(app) run at startup (e.g. register scheduler jobs)
