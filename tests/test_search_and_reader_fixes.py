"""Regression tests for hybrid search filter parity, stable pagination, chunk/child windowing, and filtered facets."""

from __future__ import annotations

import math
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from lifescribe.api.app import create_app


def _toy_embed(texts: list[str]) -> list[list[float]]:
    vecs: list[list[float]] = []
    for raw in texts:
        low = raw.lower()
        v = [
            1.0 if any(w in low for w in ("icq", "chat", "message", "quartz")) else 0.05,
            1.0 if any(w in low for w in ("travel", "kyoto", "japan")) else 0.05,
            1.0 if any(w in low for w in ("tax", "invoice")) else 0.05,
            0.1,
        ]
        norm = math.sqrt(sum(x * x for x in v)) or 1.0
        vecs.append([x / norm for x in v])
    return vecs


@pytest.mark.parametrize("with_embeddings", [False, True])
def test_hybrid_and_lexical_filter_parity_and_explicit_sort(tmp_path: Path, with_embeddings: bool) -> None:
    app = create_app(
        data_dir=tmp_path / "data",
        embed_override=_toy_embed if with_embeddings else None,
    )
    with TestClient(app) as client:
        rt = app.state.runtime
        src1 = rt.sources.create(name="Primary", root_path=str(tmp_path / "s1"))
        src2 = rt.sources.create(name="Secondary", root_path=str(tmp_path / "s2"))

        # Create a container item + child item + standalone note with distinct attributes
        parent_id = rt.items.upsert_scanned_item(
            existing_item_id=None,
            source_id=src1["id"],
            parent_item_id=None,
            content_hash="h_parent",
            sidecar_hash="",
            canonical_path=str(tmp_path / "s1" / "icq_archive.dat"),
            title="ICQ Archive Container",
            extension=".dat",
            mime_type="application/octet-stream",
            file_size=2048,
            file_mtime=100.0,
            extraction_status="ready",
            extractor_name="icq_legacy",
            warning="",
            domain="Social",
            domain_source="signature",
            content_type="chat_log",
            source_platform="icq",
            privacy_label="private",
            primary_date="2001-05-15",
            primary_date_type="created",
            word_count=50,
            duration_seconds=None,
            metadata={},
            dates=[{"date_value": "2001-05-15", "date_type": "created", "source": "export"}],
            locations=[{"country": "Japan", "city": "Kyoto", "place_label": "Kyoto, Japan", "source": "export"}],
            tags=[{"tag_type": "person", "value": "Alice Example", "source": "export"}],
            chunks=[{"locator": "0", "text": "ICQ Archive Container summary message"}],
        )
        child_id = rt.items.upsert_scanned_item(
            existing_item_id=None,
            source_id=src1["id"],
            parent_item_id=parent_id,
            content_hash="h_child",
            sidecar_hash="",
            canonical_path=str(tmp_path / "s1" / "icq_archive.dat#1"),
            title="ICQ Chat with Alice",
            extension=".dat",
            mime_type="text/plain",
            file_size=128,
            file_mtime=101.0,
            extraction_status="ready",
            extractor_name="icq_legacy",
            warning="",
            domain="Social",
            domain_source="signature",
            content_type="chat_log",
            source_platform="icq",
            privacy_label="private",
            primary_date="2001-05-16",
            primary_date_type="created",
            word_count=30,
            duration_seconds=None,
            metadata={},
            dates=[{"date_value": "2001-05-16", "date_type": "created", "source": "export"}],
            locations=[],
            tags=[{"tag_type": "person", "value": "Alice Example", "source": "export"}],
            chunks=[{"locator": "0", "text": "ICQ chat message with Alice in May"}],
        )
        note_id = rt.items.upsert_scanned_item(
            existing_item_id=None,
            source_id=src2["id"],
            parent_item_id=None,
            content_hash="h_note",
            sidecar_hash="",
            canonical_path=str(tmp_path / "s2" / "memo.md"),
            title="ICQ Memo Note",
            extension=".md",
            mime_type="text/markdown",
            file_size=512,
            file_mtime=102.0,
            extraction_status="ready",
            extractor_name="text_office",
            warning="",
            domain="Personal",
            domain_source="auto",
            content_type="note",
            source_platform="local_file",
            privacy_label="restricted",
            primary_date="2020-08-20",
            primary_date_type="document_date",
            word_count=20,
            duration_seconds=None,
            metadata={},
            dates=[{"date_value": "2020-08-20", "date_type": "document_date", "source": "file"}],
            locations=[],
            tags=[{"tag_type": "keyword", "value": "retrospective", "source": "manual"}],
            chunks=[{"locator": "0", "text": "ICQ memo note written in 2020"}],
        )
        rt.items.update_manual_annotations(note_id, user_notes="Important memo note")

        if with_embeddings:
            rt.embedder.embed_pending_sync()

        filter_cases = [
            {"q": "ICQ", "person_id": "person_absent"},
            {"q": "ICQ", "month_day": "12-31"},
            {"q": "ICQ", "month_day": "05-15"},
            {"q": "ICQ", "extension": ".pdf"},
            {"q": "ICQ", "extension": ".md"},
            {"q": "ICQ", "exclude_containers": True},
            {"q": "ICQ", "include_children": False},
            {"q": "ICQ", "source_id": src2["id"]},
            {"q": "ICQ", "source_platform": "local_file"},
            {"q": "ICQ", "privacy_label": "restricted"},
            {"q": "ICQ", "has_notes": True},
            {"q": "ICQ", "has_location": True},
            {"q": "ICQ", "sort": "size_desc"},
            {"q": "ICQ", "sort": "date_asc"},
            {"q": "ICQ", "sort": "title_asc"},
        ]
        for params in filter_cases:
            lex = client.get("/api/items", params={**params, "search_mode": "lexical"}).json()
            hyb = client.get("/api/items", params={**params, "search_mode": "hybrid"}).json()
            assert hyb["total"] == lex["total"], f"Total mismatch for {params}: lex={lex['total']} hyb={hyb['total']}"
            assert [it["id"] for it in hyb["items"]] == [it["id"] for it in lex["items"]], (
                f"Items mismatch for {params} (with_embeddings={with_embeddings})"
            )

        # Verify filtered facets return accurate counts for Kyoto / Japan / Personal
        facets = client.get("/api/items/facets", params={"q": "ICQ"}).json()
        assert facets["filtered"] is True
        dom_map = {d["value"]: d["count"] for d in facets["domains"]}
        assert dom_map == {"Social": 2, "Personal": 1}
        country_map = {c["value"]: c["count"] for c in facets["countries"]}
        assert country_map == {"Japan": 1}


def test_hybrid_pagination_stable_totals_no_duplicates(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "data")
    with TestClient(app) as client:
        rt = app.state.runtime
        src = rt.sources.create(name="Bulk", root_path=str(tmp_path))
        with rt.db.write() as conn:
            conn.executemany(
                "INSERT INTO items(id, source_id, content_hash, canonical_path, title, extension, extraction_status, imported_at, updated_at, primary_date) VALUES(?,?,?,?,?,'.txt','ready','2020','2020','2020-03-07')",
                ((f"item_{i:04d}", src["id"], f"h_{i}", f"/tmp/{i}.txt", f"Note {i:04d}") for i in range(260)),
            )
            conn.executemany(
                "INSERT INTO chunks_fts(text, item_id, chunk_id) VALUES(?,?,?)",
                ((f"travel journal entry {i} kyoto", f"item_{i:04d}", i + 1) for i in range(260)),
            )
            conn.execute(
                "INSERT INTO chunks(id, item_id, chunk_index, locator, text) SELECT chunk_id, item_id, 0, '0', text FROM chunks_fts"
            )

        seen_ids: set[str] = set()
        totals: list[int] = []
        for offset in (0, 40, 80, 120, 160, 200, 240):
            res = client.get(
                "/api/items",
                params={"q": "travel", "limit": 40, "offset": offset, "search_mode": "hybrid"},
            ).json()
            totals.append(res["total"])
            for it in res["items"]:
                assert it["id"] not in seen_ids, f"Duplicate item {it['id']} at offset {offset}"
                seen_ids.add(it["id"])

        assert all(t == 260 for t in totals), f"Unstable totals across pages: {totals}"
        assert len(seen_ids) == 260


@pytest.mark.parametrize("chunk_count", [199, 200, 201, 206, 1200])
def test_large_chunk_windowing_and_search_match_visibility(tmp_path: Path, chunk_count: int) -> None:
    app = create_app(data_dir=tmp_path / "data")
    with TestClient(app) as client:
        rt = app.state.runtime
        src = rt.sources.create(name="LongDocs", root_path=str(tmp_path))
        last_idx = chunk_count - 1
        chunks = [
            {
                "locator": f"Section {i + 1}",
                "text": "terminalquartz unique passage at end" if i == last_idx else f"ordinary passage number {i}",
            }
            for i in range(chunk_count)
        ]
        item_id = rt.items.upsert_scanned_item(
            existing_item_id=None,
            source_id=src["id"],
            parent_item_id=None,
            content_hash=f"h_long_{chunk_count}",
            sidecar_hash="",
            canonical_path=str(tmp_path / f"long_{chunk_count}.txt"),
            title=f"Long Document {chunk_count}",
            extension=".txt",
            mime_type="text/plain",
            file_size=1024,
            file_mtime=100.0,
            extraction_status="ready",
            extractor_name="text_office",
            warning="",
            domain="Notes",
            domain_source="auto",
            content_type="document",
            source_platform="local_file",
            privacy_label="private",
            primary_date="2024-06-01",
            primary_date_type="document_date",
            word_count=chunk_count * 4,
            duration_seconds=None,
            metadata={},
            dates=[],
            locations=[],
            tags=[],
            chunks=chunks,
        )

        # Search finds the item and returns the winning match_chunk_id
        sr = client.get("/api/items", params={"q": "terminalquartz", "search_mode": "lexical"}).json()
        assert sr["total"] == 1
        match_chunk_id = sr["items"][0]["match_chunk_id"]
        assert match_chunk_id is not None and match_chunk_id > 0

        # Opening item detail with around_chunk_id or q returns a window containing the final matched passage!
        det_by_chunk = client.get(f"/api/items/{item_id}", params={"around_chunk_id": match_chunk_id}).json()
        assert det_by_chunk["chunks_total"] == chunk_count
        assert any("terminalquartz" in c["text"] for c in det_by_chunk["chunks"])

        det_by_q = client.get(f"/api/items/{item_id}", params={"q": "terminalquartz"}).json()
        assert any("terminalquartz" in c["text"] for c in det_by_q["chunks"])

        # Paginated /chunks endpoint can traverse from start to end
        if chunk_count > 200:
            p1 = client.get(f"/api/items/{item_id}/chunks", params={"offset": 0, "limit": 200}).json()
            assert p1["has_more"] is True
            assert p1["total"] == chunk_count
            p_last = client.get(
                f"/api/items/{item_id}/chunks",
                params={"offset": chunk_count - 10, "limit": 200},
            ).json()
            assert p_last["has_prev"] is True
            assert p_last["has_more"] is False
            assert any("terminalquartz" in c["text"] for c in p_last["chunks"])


def test_large_children_pagination(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "data")
    with TestClient(app) as client:
        rt = app.state.runtime
        src = rt.sources.create(name="Mail", root_path=str(tmp_path))
        parent_id = rt.items.upsert_scanned_item(
            existing_item_id=None,
            source_id=src["id"],
            parent_item_id=None,
            content_hash="h_pst",
            sidecar_hash="",
            canonical_path=str(tmp_path / "archive.pst"),
            title="Archive PST",
            extension=".pst",
            mime_type="application/octet-stream",
            file_size=5000,
            file_mtime=100.0,
            extraction_status="ready",
            extractor_name="outlook_pst",
            warning="",
            domain="Work",
            domain_source="auto",
            content_type="email",
            source_platform="outlook",
            privacy_label="private",
            primary_date="2023-01-01",
            primary_date_type="created",
            word_count=0,
            duration_seconds=None,
            metadata={},
            dates=[],
            locations=[],
            tags=[],
            chunks=[],
        )
        children = [
            {
                "source_id": src["id"],
                "parent_item_id": parent_id,
                "content_hash": f"ch_{i}",
                "canonical_path": f"{tmp_path / 'archive.pst'}#{i}",
                "title": f"Email {i:03d}",
                "extension": ".pst",
                "mime_type": "text/plain",
                "file_mtime": 100.0,
                "extraction_status": "ready",
                "extractor_name": "outlook_pst",
                "warning": "",
                "domain": "Work",
                "domain_source": "auto",
                "content_type": "email",
                "source_platform": "outlook",
                "privacy_label": "private",
                "primary_date": "2023-01-01",
                "primary_date_type": "created",
                "word_count": 5,
                "metadata": {},
                "dates": [],
                "locations": [],
                "tags": [],
                "chunks": [],
            }
            for i in range(250)
        ]
        rt.items.insert_auto_children_batch(children)

        det = client.get(f"/api/items/{parent_id}").json()
        assert det["children_total"] == 250
        assert len(det["children"]) == 200
        assert det["children_has_more"] is True

        p2 = client.get(f"/api/items/{parent_id}/children", params={"offset": 200, "limit": 200}).json()
        assert p2["total"] == 250
        assert len(p2["children"]) == 50
        assert p2["has_more"] is False
