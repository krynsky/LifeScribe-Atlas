"""Version consistency check across pyproject.toml, package __init__, web/package.json, and runtime API."""

from __future__ import annotations

import json
import re
from pathlib import Path

from fastapi.testclient import TestClient

from lifescribe import __version__
from lifescribe.api.app import create_app


def test_version_consistency_across_manifests_and_runtime(tmp_path: Path) -> None:
    repo_root = Path(__file__).resolve().parents[1]

    pyproject_text = (repo_root / "pyproject.toml").read_text(encoding="utf-8")
    m = re.search(r'(?m)^version\s*=\s*"([^"]+)"', pyproject_text)
    assert m is not None, "Could not locate version in pyproject.toml"
    pyproject_version = m.group(1)

    web_pkg = json.loads((repo_root / "web" / "package.json").read_text(encoding="utf-8"))
    web_version = web_pkg["version"]

    assert __version__ == pyproject_version, f"__init__.py ({__version__}) != pyproject.toml ({pyproject_version})"
    assert __version__ == web_version, f"__init__.py ({__version__}) != web/package.json ({web_version})"

    app = create_app(data_dir=tmp_path / "data")
    with TestClient(app) as client:
        status = client.get("/api/system/status").json()
        assert status["version"] == __version__
