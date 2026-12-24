"""Serve live documentation markdown files from the repository."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, HTTPException

router = APIRouter(prefix="/api/docs", tags=["docs"])

PROJECT_ROOT = Path(__file__).resolve().parents[5]
USER_GUIDE_PATH = PROJECT_ROOT / "docs" / "USER_GUIDE.md"


@router.get("/user-guide")
def get_user_guide():
    """Return the current contents of docs/USER_GUIDE.md directly from disk."""
    if not USER_GUIDE_PATH.is_file():
        raise HTTPException(
            status_code=404,
            detail="User guide file (docs/USER_GUIDE.md) was not found.",
        )

    content = USER_GUIDE_PATH.read_text(encoding="utf-8")
    stat = USER_GUIDE_PATH.stat()
    updated_at = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat()

    return {
        "title": "LifeScribe Atlas — User Guide",
        "path": "docs/USER_GUIDE.md",
        "absolute_path": str(USER_GUIDE_PATH),
        "updated_at": updated_at,
        "size_bytes": stat.st_size,
        "content": content,
    }
