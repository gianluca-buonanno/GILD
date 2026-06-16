"""Unit tests for the pure RRF fusion."""

from __future__ import annotations

from gild.vector.recall import rrf_fuse


def test_rrf_rewards_agreement():
    # 'x' appears in BOTH lists; 'y'/'z' appear in only one each -> x wins on agreement.
    fused = rrf_fuse([["x", "y"], ["x", "z"]])
    assert fused[0] == "x"
    assert set(fused) == {"x", "y", "z"}


def test_rrf_single_list_preserves_order():
    assert rrf_fuse([["x", "y", "z"]]) == ["x", "y", "z"]


def test_rrf_empty():
    assert rrf_fuse([]) == []
    assert rrf_fuse([[], []]) == []
