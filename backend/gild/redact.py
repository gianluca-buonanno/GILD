"""On-device PII redaction engine for the egress firewall.

Pure + synchronous: regex/user-term detectors, redact/block application, and an in-memory audit
ring (which records only counts + a host — never the raw PII). It is wired into the single
outbound httpx transport (net.py) so it runs at the SAME choke point as the offline kill-switch,
and ONLY for non-loopback hosts — local Ollama traffic is never inspected or altered.

Live settings are held here; persistence (survive restarts) is done by the kernel /redact route
and startup, which call apply_settings()/settings_dict().
"""

from __future__ import annotations

import re
from datetime import datetime, timezone
from urllib.parse import parse_qsl, urlencode


def _luhn(num: str) -> bool:
    digits = [int(c) for c in num if c.isdigit()]
    if len(digits) < 13:
        return False
    total = 0
    for i, d in enumerate(reversed(digits)):
        if i % 2 == 1:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    return total % 10 == 0


def _valid_ip(m: str) -> bool:
    parts = m.split(".")
    return len(parts) == 4 and all(p.isdigit() and 0 <= int(p) <= 255 for p in parts)


DETECTORS: list[dict] = [
    {"name": "email", "label": "Email", "re": re.compile(r"\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b")},
    {"name": "phone", "label": "Phone", "re": re.compile(r"(?<!\d)(?:\+?\d{1,2}[\s.\-]?)?\(?\d{3}\)?[\s.\-]\d{3}[\s.\-]\d{4}(?!\d)")},
    {"name": "ssn", "label": "SSN", "re": re.compile(r"\b\d{3}-\d{2}-\d{4}\b")},
    {"name": "credit_card", "label": "Card", "re": re.compile(r"\b(?:\d[ \-]?){13,19}\b"), "validate": _luhn},
    {"name": "ip", "label": "IP", "re": re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b"), "validate": _valid_ip},
    {
        "name": "api_key",
        "label": "Secret",
        "re": re.compile(
            r"\b(?:sk-[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_\-]{20,}|xox[baprs]-[A-Za-z0-9\-]{10,})\b"
        ),
    },
]
_LABELS: dict[str, str] = {d["name"]: d["label"] for d in DETECTORS}
_LABELS["custom"] = "Redacted"

_state: dict = {
    "enabled": False,
    "mode": "redact",  # "redact" | "block"
    "detectors": {d["name"]: True for d in DETECTORS},
    "terms": [],  # list[str] — your own always-redact terms (name, address, employer…)
}
_audit: list[dict] = []
_seq = 0


def enabled() -> bool:
    return bool(_state["enabled"])


def mode() -> str:
    return _state["mode"]


def settings_dict() -> dict:
    return {
        "enabled": _state["enabled"],
        "mode": _state["mode"],
        "detectors": [
            {"name": d["name"], "label": d["label"], "enabled": _state["detectors"].get(d["name"], True)}
            for d in DETECTORS
        ],
        "terms": list(_state["terms"]),
    }


def apply_settings(s: dict | None) -> None:
    if not isinstance(s, dict):
        return
    if "enabled" in s:
        _state["enabled"] = bool(s["enabled"])
    if s.get("mode") in ("redact", "block"):
        _state["mode"] = s["mode"]
    det = s.get("detectors")
    if isinstance(det, dict):
        for k, v in det.items():
            if k in _state["detectors"]:
                _state["detectors"][k] = bool(v)
    elif isinstance(det, list):  # settings_dict round-trip
        for d in det:
            if isinstance(d, dict) and d.get("name") in _state["detectors"]:
                _state["detectors"][d["name"]] = bool(d.get("enabled", True))
    if isinstance(s.get("terms"), list):
        _state["terms"] = [str(t).strip() for t in s["terms"] if str(t).strip()][:100]


def _matches(text: str) -> list[dict]:
    out: list[dict] = []
    for d in DETECTORS:
        if not _state["detectors"].get(d["name"], True):
            continue
        validate = d.get("validate")
        for m in d["re"].finditer(text):
            val = m.group(0)
            if validate and not validate(val):
                continue
            out.append({"type": d["name"], "start": m.start(), "end": m.end(), "value": val})
    for term in _state["terms"]:
        if not term:
            continue
        for m in re.finditer(re.escape(term), text, re.IGNORECASE):
            out.append({"type": "custom", "start": m.start(), "end": m.end(), "value": m.group(0)})
    # sort, then drop overlaps (keep the earliest / longest)
    out.sort(key=lambda x: (x["start"], -(x["end"] - x["start"])))
    kept: list[dict] = []
    last = -1
    for m in out:
        if m["start"] >= last:
            kept.append(m)
            last = m["end"]
    return kept


def _placeholder(t: str) -> str:
    return "[" + _LABELS.get(t, "REDACTED").upper() + "]"


def _redact_str(text: str) -> tuple[str, list[dict]]:
    ms = _matches(text)
    if not ms:
        return text, []
    new = text
    for m in reversed(ms):
        new = new[: m["start"]] + _placeholder(m["type"]) + new[m["end"] :]
    return new, ms


def process_text(text: str) -> tuple[str, list[dict], bool]:
    """Returns (new_text, matches, should_block)."""
    ms = _matches(text)
    if not ms:
        return text, [], False
    if _state["mode"] == "block":
        return text, ms, True
    new, _ = _redact_str(text)
    return new, ms, False


def process_query(qs: str) -> tuple[str, list[dict], bool]:
    """Redact values inside a urlencoded query/body (search queries etc.)."""
    try:
        pairs = parse_qsl(qs, keep_blank_values=True)
    except Exception:
        return process_text(qs)
    all_ms: list[dict] = []
    out_pairs: list[tuple[str, str]] = []
    changed = False
    for k, v in pairs:
        ms = _matches(v)
        if ms:
            all_ms += ms
            if _state["mode"] == "block":
                return qs, all_ms, True
            nv, _ = _redact_str(v)
            out_pairs.append((k, nv))
            changed = True
        else:
            out_pairs.append((k, v))
    if not changed:
        return qs, all_ms, False
    return urlencode(out_pairs), all_ms, False


def _event_counts(matches: list[dict]) -> list[dict]:
    counts: dict[str, int] = {}
    for m in matches:
        counts[m["type"]] = counts.get(m["type"], 0) + 1
    return [{"type": t, "label": _LABELS.get(t, t), "count": c} for t, c in counts.items()]


def record_event(host: str | None, mode_: str, matches: list[dict]) -> None:
    global _seq
    if not matches:
        return
    _seq += 1
    _audit.insert(
        0,
        {
            "id": _seq,
            "ts": datetime.now(timezone.utc).isoformat(),
            "host": host or "?",
            "mode": mode_,
            "items": _event_counts(matches),
        },
    )
    del _audit[50:]


def recent_events() -> list[dict]:
    return list(_audit)


def test(text: str) -> dict:
    """Preview: what would be detected + the redacted result. Shows values (it's the user's input)."""
    ms = _matches(text)
    new, _ = _redact_str(text)
    return {
        "detections": [{"type": m["type"], "label": _LABELS.get(m["type"], m["type"]), "value": m["value"]} for m in ms],
        "redacted": new,
    }
