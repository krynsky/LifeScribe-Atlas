"""Tests for upgraded ArchiveToolService (Finance, Health, Family, People), Evidence-Only routing, and Chat session rename."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

from fastapi.testclient import TestClient

from lifescribe.api.app import create_app
from lifescribe.db.repositories.items import rebuild_item_fts


def _seed_sample_data(app) -> dict[str, str]:
    rt = app.state.runtime
    with rt.db.write() as conn:
        conn.execute(
            """
            INSERT INTO sources (id, name, root_path, mode, enabled, created_at)
            VALUES ('src1', 'Test Archive', 'C:/test', 'reference', 1, '2025-01-01T00:00:00Z')
            """
        )
        conn.execute(
            """
            INSERT INTO items (
                id, source_id, content_hash, canonical_path, title, extension, mime_type,
                file_size, availability, extraction_status, extractor_name, domain, domain_source,
                content_type, source_platform, privacy_label, primary_date, primary_date_type,
                word_count, user_notes, imported_at, updated_at
            ) VALUES (
                'item-doc-1', 'src1', 'h1', 'C:/test/trip.txt', 'Kyoto Autumn Journal', '.txt', 'text/plain',
                200, 'available', 'ready', 'text', 'Travel & Places', 'manual',
                'note', 'local_file', 'private', '2024-11-12', 'content',
                42, 'Great trip with Alice', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z'
            )
            """
        )
        conn.execute(
            """
            INSERT INTO chunks (id, item_id, chunk_index, locator, text)
            VALUES (1, 'item-doc-1', 0, 'Paragraph 1', 'Walked through Arashiyama bamboo grove with Alice in Kyoto.')
            """
        )
        rebuild_item_fts(conn, "item-doc-1")
        conn.execute(
            """
            INSERT INTO financial_transactions (
                item_id, tx_date, tx_year, tx_month, account_name, account_type,
                business_entity, payee, category, top_category, amount, is_transfer,
                is_investment, memo, source_platform
            ) VALUES (
                'item-doc-1', '2024-06-15', 2024, 6, 'Checking', 'Checking',
                '', 'REI Co-op', 'Outdoor Gear', 'Shopping', -185.50, 0,
                0, 'Hiking boots', 'schwab'
            )
            """
        )
        conn.execute(
            """
            INSERT INTO health_clinical_records (
                item_id, record_type, recorded_at, date_day, year,
                name, value_num, value_text, unit, abnormal_flag, provider, source_platform
            ) VALUES (
                'item-doc-1', 'lab', '2024-09-10', '2024-09-10', 2024,
                'LDL Cholesterol', 142.0, '142', 'mg/dL', 'high', 'Kaiser Permanente', 'kaiser'
            )
            """
        )
    alice = rt.people.create_person(display_name="Alice Chen", relationship="friend")
    with rt.db.write() as conn:
        conn.execute(
            """
            INSERT INTO item_people (item_id, person_id, raw_label, normalized_label, source, verified)
            VALUES ('item-doc-1', ?, 'Alice Chen', 'alice chen', 'manual', 1)
            """,
            (alice["id"],),
        )
    return {"item_id": "item-doc-1", "person_id": alice["id"]}


def test_structured_pillar_tools_and_canonical_person_filter(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "data", enable_watcher=False)
    ids = _seed_sample_data(app)
    tools = app.state.runtime.tools

    # 1. lookup_person + person_id filtered search_archive
    p_res = tools.lookup_person(query="Alice")
    assert p_res["total"] >= 1
    assert any(p["person_id"] == ids["person_id"] for p in p_res["people"])

    s_res = tools.search_archive("Arashiyama", person_id=ids["person_id"])
    assert s_res["total_returned"] == 1
    assert s_res["hits"][0]["item_id"] == ids["item_id"]

    # 2. get_item_details includes canonical people
    det = tools.get_item_details(ids["item_id"])
    assert any(p["person_id"] == ids["person_id"] for p in det["people"])

    # 3. query_finance
    fin_ov = tools.query_finance(section="overview")
    assert fin_ov["kpis"]["tx_count"] == 1
    fin_led = tools.query_finance(section="ledger", q="REI")
    assert fin_led["total"] == 1
    assert fin_led["transactions"][0]["payee"] == "REI Co-op"

    # 4. query_personal_health
    hl_cl = tools.query_personal_health(section="clinical", abnormal_only=True)
    assert hl_cl["total"] == 1
    assert hl_cl["records"][0]["name"] == "LDL Cholesterol"
    assert hl_cl["records"][0]["is_abnormal"] is True

    # 5. query_family_history (empty DB returns clean structure)
    fam_ov = tools.query_family_history(section="overview")
    assert fam_ov["section"] == "overview"


def test_evidence_only_pillar_routing_and_session_rename(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "data", enable_watcher=False)
    _seed_sample_data(app)
    client = TestClient(app)

    # Personal health query must route to query_personal_health (NOT archive_health duplicates!)
    async def _collect(msg: str, filters: dict | None = None):
        evs = []
        async for ev in app.state.runtime.orchestrator.send_stream(message=msg, filters=filters or {}):
            evs.append(ev)
        return evs

    hl_events = asyncio.run(_collect("Summarize my abnormal lab results"))
    tool_events = [e.data for e in hl_events if e.event == "tool_call"]
    assert tool_events and tool_events[0]["tool"] == "query_personal_health"
    assert tool_events[0].get("summary", {}).get("kind") == "health"
    session_id = next(e.data["session_id"] for e in hl_events if e.event == "session")

    # Finance query routes to query_finance
    fin_events = asyncio.run(_collect("Summarize my 2024 financial spending", {"domain": "Finance"}))
    fin_tools = [e.data for e in fin_events if e.event == "tool_call"]
    assert fin_tools and fin_tools[0]["tool"] == "query_finance"

    # Rename session via PATCH API
    resp = client.patch(
        f"/api/chat/sessions/{session_id}",
        json={"title": "2024 Lab Check"},
        headers={"X-LifeScribe-Request": "1"},
    )
    assert resp.status_code == 200
    assert resp.json()["title"] == "2024 Lab Check"

    # MCP info exposes the 4 new tools
    mcp_resp = client.get("/api/mcp/info")
    assert mcp_resp.status_code == 200
    mcp_tools = mcp_resp.json()["tools"]
    for expected in ("query_finance", "query_personal_health", "query_family_history", "lookup_person"):
        assert expected in mcp_tools


def test_reasoning_token_exhaustion_recovers_with_citations(tmp_path: Path) -> None:
    import httpx

    call_count = {"n": 0}

    def _mock_handler(request: httpx.Request) -> httpx.Response:
        call_count["n"] += 1
        body = json.loads(request.content.decode("utf-8"))
        # Call 1: tool call to search_archive
        if call_count["n"] == 1:
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "finish_reason": "tool_calls",
                            "message": {
                                "role": "assistant",
                                "content": None,
                                "tool_calls": [
                                    {
                                        "id": "call_1",
                                        "type": "function",
                                        "function": {
                                            "name": "search_archive",
                                            "arguments": json.dumps({"query": "Arashiyama"}),
                                        },
                                    }
                                ],
                            },
                        }
                    ]
                },
            )
        # Call 2: reasoning model exhausts max_tokens inside reasoning_content with empty content
        if call_count["n"] == 2:
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "finish_reason": "length",
                            "message": {
                                "role": "assistant",
                                "content": "",
                                "reasoning_content": "Thinking through all the Kyoto trip notes...",
                            },
                        }
                    ]
                },
            )
        # Call 3 (stream_chat compact synthesis): also returns only reasoning and empty content
        assert body.get("stream") is True
        assert body.get("max_tokens", 0) >= 4096
        sse = (
            'data: {"choices":[{"delta":{"reasoning_content":"Still thinking..."},"finish_reason":null}]}\n\n'
            'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n'
            "data: [DONE]\n\n"
        )
        return httpx.Response(200, text=sse, headers={"content-type": "text/event-stream"})

    transport = httpx.MockTransport(_mock_handler)
    app = create_app(data_dir=tmp_path / "data", enable_watcher=False, llm_transport=transport)
    _seed_sample_data(app)
    app.state.runtime.llm.save_config(
        {
            "provider": "unsloth",
            "base_url": "http://127.0.0.1:8888/v1",
            "model": "Inkling-2-Mini-GGUF",
            "enable_tool_calling": True,
        }
    )

    async def _collect():
        evs = []
        async for ev in app.state.runtime.orchestrator.send_stream(message="What trips did I take to Kyoto?"):
            evs.append(ev)
        return evs

    events = asyncio.run(_collect())
    chunks = "".join(e.data.get("delta", "") for e in events if e.event == "chunk")
    cite_events = [e.data for e in events if e.event == "citations"]
    assert "Kyoto Autumn Journal" in chunks
    assert "[S1]" in chunks
    assert cite_events and len(cite_events[-1]["citations"]) == 1
    assert cite_events[-1]["citations"][0]["item_id"] == "item-doc-1"

