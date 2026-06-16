"""Pytest setup: isolate GILD_HOME to a temp dir BEFORE any gild import resolves paths."""

import os
import tempfile

os.environ.setdefault("GILD_HOME", tempfile.mkdtemp(prefix="gild-test-"))
