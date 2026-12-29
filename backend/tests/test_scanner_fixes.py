"""Regression tests for Windows 64-bit st_dev masking (#2) and FTS5 insert fast-path (#3)."""

from __future__ import annotations

import sqlite3
from pathlib import Path
from types import SimpleNamespace

from lifescribe.db.connection import Database
from lifescribe.db.repositories.items import ItemsRepository, rebuild_item_fts
from lifescribe.ingest.scanner import _stat_identity


def test_stat_identity_masks_unsigned_64bit_windows_st_dev() -> None:
    high_bit_dev = (1 << 63) | 0x1234_5678_9ABC_DEF0
    high_bit_ino = (1 << 63) | 0x0FED_CBA9_8765_4321
    st = SimpleNamespace(st_dev=high_bit_dev, st_ino=high_bit_ino)

    fdev, fino = _stat_identity(st)  # type: ignore[arg-type]
    assert fdev is not None and 0 <= fdev <= 0x7FFF_FFFF_FFFF_FFFF
    assert fino is not None and 0 <= fino <= 0x7FFF_FFFF_FFFF_FFFF
    assert fdev == (high_bit_dev & 0x7FFF_FFFF_FFFF_FFFF)
    assert fino == (high_bit_ino & 0x7FFF_FFFF_FFFF_FFFF)

    # Confirm SQLite accepts the masked values without OverflowError
    conn = sqlite3.connect(":memory:")
    conn.execute("CREATE TABLE t (dev INTEGER, ino INTEGER)")
    conn.execute("INSERT INTO t (dev, ino) VALUES (?, ?)", (fdev, fino))
    assert conn.execute("SELECT dev, ino FROM t").fetchone() == (fdev, fino)
    conn.close()


def test_rebuild_item_fts_skips_delete_for_new_items(tmp_path: Path) -> None:
    db = Database(tmp_path / "fts_perf.db")
    db.run_migrations()
    repo = ItemsRepository(db)

    now = "2026-12-29T00:00:00Z"
    with db.write() as conn:
        conn.execute(
            "INSERT INTO sources (id, name, root_path, enabled, created_at) VALUES ('s1', 'Src', '/tmp/s1', 1, ?)",
            (now,),
        )

    # Trace SQL statements to confirm DELETE FROM chunks_fts is skipped on new insert
    executed_sql: list[str] = []
    with db.write() as conn:
        conn.set_trace_callback(executed_sql.append)
        conn.execute(
            """
            INSERT INTO items (id, source_id, content_hash, canonical_path, title, extension,
                               content_type, domain, source_platform, primary_date, word_count,
                               availability, extraction_status, imported_at, updated_at)
            VALUES ('item1', 's1', 'h1', '/tmp/s1/a.txt', 'Alpha Note', '.txt',
                    'note', 'Knowledge', 'local_file', '2026-12-29', 3,
                    'available', 'ready', ?, ?)
            """,
            (now, now),
        )
        conn.execute(
            "INSERT INTO chunks (item_id, chunk_index, locator, text) VALUES ('item1', 0, 'Section 1', 'searchable phrase')"
        )
        rebuild_item_fts(conn, "item1", is_new=True)
        conn.set_trace_callback(None)

    assert not any("DELETE FROM chunks_fts" in sql for sql in executed_sql)
    res = repo.search_items(q="searchable")
    assert res["total"] == 1 and res["items"][0]["id"] == "item1"

    # On update (is_new=False), DELETE FROM chunks_fts MUST run so stale FTS rows are replaced
    executed_sql.clear()
    with db.write() as conn:
        conn.set_trace_callback(executed_sql.append)
        conn.execute("UPDATE chunks SET text = 'updated phrase' WHERE item_id = 'item1'")
        rebuild_item_fts(conn, "item1", is_new=False)
        conn.set_trace_callback(None)

    assert any("DELETE FROM chunks_fts" in sql for sql in executed_sql)
    assert repo.search_items(q="searchable")["total"] == 0
    assert repo.search_items(q="updated")["total"] == 1
