"""Tests for ICS Calendar (.ics/.ical) and GPX Track (.gpx) extractors."""

from __future__ import annotations

from pathlib import Path

from lifescribe.extractors.registry import ExtractorRegistry, get_capabilities


def test_ics_single_flight_booking_extracts_people_geo_and_travel_flag(tmp_path: Path) -> None:
    ics_path = tmp_path / "flight_sfo_hnd.ics"
    ics_path.write_text(
        "\r\n".join(
            [
                "BEGIN:VCALENDAR",
                "VERSION:2.0",
                "PRODID:-//TripIt//NONSGML TripIt//EN",
                "X-WR-CALNAME:Travel Plans",
                "BEGIN:VEVENT",
                "UID:flight-ua837-2025",
                "DTSTART:20250412T113000Z",
                "DTEND:20250413T054500Z",
                "SUMMARY:Flight UA 837 to Tokyo\\, Japan",
                "LOCATION:San Francisco International Airport (SFO)",
                "GEO:37.621313;-122.378955",
                "ORGANIZER;CN=\"United Airlines\":mailto:receipts@united.example",
                "ATTENDEE;CN=Jamie Rivera:mailto:jamie@example.com",
                "DESCRIPTION:Confirmation #ABC123\\nSeat 14A",
                "  window seat",
                "CATEGORIES:Travel,Flight",
                "END:VEVENT",
                "END:VCALENDAR",
            ]
        ),
        encoding="utf-8",
    )

    registry = ExtractorRegistry()
    ext = registry.select(ics_path)
    assert ext.name == "ics_calendar"

    res = registry.extract(ics_path)
    assert res.extraction_status == "ready"
    assert res.source_platform == "ics_calendar"
    assert res.content_type == "note"
    assert res.suggested_domain == "Location"
    assert res.title == "Flight UA 837 to Tokyo, Japan"
    assert res.primary_date == "2025-04-12T11:30:00Z"
    assert res.metadata["is_travel_booking"] is True
    assert res.metadata["event_kind"] == "calendar_event"
    assert len(res.locations) == 1
    assert abs(res.locations[0].latitude - 37.621313) < 1e-5
    person_tags = {t.value for t in res.tags if t.tag_type == "person"}
    assert "Jamie Rivera" in person_tags
    kw_tags = {t.value for t in res.tags if t.tag_type == "keyword"}
    assert "calendar" in kw_tags
    assert "travel-booking" in kw_tags
    assert "window seat" in res.chunks[0].text


def test_ics_multi_event_calendar_emits_sub_items(tmp_path: Path) -> None:
    ics_path = tmp_path / "personal.ics"
    ics_path.write_text(
        "\n".join(
            [
                "BEGIN:VCALENDAR",
                "VERSION:2.0",
                "X-WR-CALNAME:Personal Calendar",
                "BEGIN:VEVENT",
                "UID:ev-1",
                "DTSTART;VALUE=DATE:20240601",
                "SUMMARY:Dentist Appointment",
                "END:VEVENT",
                "BEGIN:VEVENT",
                "UID:ev-2",
                "DTSTART;TZID=America/Los_Angeles:20240715T150000",
                "DTEND;TZID=America/Los_Angeles:20240718T110000",
                "SUMMARY:Hotel Check-in Kyoto",
                "LOCATION:Kyoto Station",
                "END:VEVENT",
                "END:VCALENDAR",
            ]
        ),
        encoding="utf-8",
    )

    res = ExtractorRegistry().extract(ics_path)
    assert res.extraction_status == "ready"
    assert res.title == "Personal Calendar"
    assert res.metadata["event_kind"] == "calendar_bundle"
    assert res.metadata["travel_booking_count"] == 1
    assert len(res.sub_items) == 2
    assert res.sub_items[0].title == "Dentist Appointment"
    assert res.sub_items[0].primary_date == "2024-06-01"
    assert res.sub_items[0].suggested_domain == "Personal"
    assert res.sub_items[1].title == "Hotel Check-in Kyoto"
    assert res.sub_items[1].primary_date == "2024-07-15T15:00:00"
    assert res.sub_items[1].suggested_domain == "Location"
    assert res.sub_items[1].metadata["is_travel_booking"] is True


def test_gpx_track_and_waypoints_extraction(tmp_path: Path) -> None:
    gpx_path = tmp_path / "marin_headlands_hike.gpx"
    gpx_path.write_text(
        """<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Garmin Connect" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>Marin Headlands Loop</name>
    <time>2025-05-10T15:00:00Z</time>
  </metadata>
  <wpt lat="37.8270" lon="-122.4994">
    <ele>240.0</ele>
    <time>2025-05-10T15:30:00Z</time>
    <name>Hawk Hill Overlook</name>
  </wpt>
  <trk>
    <name>Hawk Hill Trail</name>
    <type>hiking</type>
    <trkseg>
      <trkpt lat="37.8324" lon="-122.4795"><ele>50.0</ele><time>2025-05-10T15:00:00Z</time></trkpt>
      <trkpt lat="37.8295" lon="-122.4890"><ele>150.0</ele><time>2025-05-10T15:15:00Z</time></trkpt>
      <trkpt lat="37.8270" lon="-122.4994"><ele>240.0</ele><time>2025-05-10T15:30:00Z</time></trkpt>
    </trkseg>
  </trk>
</gpx>
""",
        encoding="utf-8",
    )

    registry = ExtractorRegistry()
    ext = registry.select(gpx_path)
    assert ext.name == "gpx_track"

    res = registry.extract(gpx_path)
    assert res.extraction_status == "ready"
    assert res.content_type == "location_history"
    assert res.source_platform == "gpx"
    assert res.suggested_domain == "Location"
    assert res.title == "Marin Headlands Loop"
    assert res.primary_date == "2025-05-10T15:00:00Z"
    assert res.duration_seconds == 1800.0
    assert len(res.track_points) == 3
    assert res.metadata["waypoints"] == 1
    assert res.metadata["distance_meters"] > 1500
    assert res.metadata["elevation_gain_m"] == 190.0
    kinds = {loc.location_kind for loc in res.locations}
    assert "visit" in kinds
    assert "activity" in kinds
    kw_tags = {t.value for t in res.tags if t.tag_type == "keyword"}
    assert "gpx" in kw_tags
    assert "hiking" in kw_tags


def test_capabilities_include_ics_and_gpx() -> None:
    caps = get_capabilities()
    assert caps["dedicated_extractor_count"] == 43
    assert ".gpx" in caps["supported_extensions"]
    assert ".ics" in caps["supported_extensions"]
    assert ".ical" in caps["supported_extensions"]
    assert len(caps["supported_extensions"]) == 61
