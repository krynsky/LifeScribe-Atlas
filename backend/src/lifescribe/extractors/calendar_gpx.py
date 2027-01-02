"""Dedicated extractors for ICS Calendar (.ics/.ical) and GPX GPS Tracks (.gpx)."""

from __future__ import annotations

import math
import re
from datetime import datetime
from pathlib import Path
from typing import Any

from defusedxml import ElementTree as SafeET

from lifescribe.extractors.geo import resolve_coordinates
from lifescribe.extractors.text_office import decode_bytes, read_bounded_bytes
from lifescribe.extractors.types import (
    BaseExtractor,
    ExtractedChunk,
    ExtractedDate,
    ExtractedLocation,
    ExtractedSubItem,
    ExtractedTag,
    ExtractedTrackPoint,
    ExtractionResult,
)
from lifescribe.extractors.vault_exports import _clean_iso_timestamp

_ICS_DATETIME_RE = re.compile(
    r"^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$"
)
_ICS_TRAVEL_RE = re.compile(
    r"\b(flight|airline|boarding|hotel|check-?in|check-?out|airbnb|vrbo|resort|itinerary|"
    r"reservation|rental car|car rental|amtrak|train to|ferry|cruise|airport|confirmation\s*#?)\b",
    re.IGNORECASE,
)
_ICS_CN_RE = re.compile(r"CN=([^;:]+)", re.IGNORECASE)
_ICS_MAILTO_RE = re.compile(r"mailto:([^\s;]+)", re.IGNORECASE)


def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371008.8
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = (
        math.sin(d_lat / 2.0) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(d_lon / 2.0) ** 2
    )
    return 2.0 * r * math.asin(min(1.0, math.sqrt(max(0.0, a))))


def _unescape_ics(val: str) -> str:
    return (
        val.replace("\\n", "\n")
        .replace("\\N", "\n")
        .replace("\\,", ",")
        .replace("\\;", ";")
        .replace("\\\\", "\\")
        .strip()
    )


def _parse_ics_datetime(raw_val: str) -> str | None:
    s = (raw_val or "").strip()
    if not s:
        return None
    m = _ICS_DATETIME_RE.match(s)
    if m:
        yr, mo, dy, hh, mm, ss, z = m.groups()
        if hh is not None:
            return f"{yr}-{mo}-{dy}T{hh}:{mm}:{ss}{z or ''}"
        return f"{yr}-{mo}-{dy}"
    return _clean_iso_timestamp(s)


def _unfold_ics_lines(text: str) -> list[str]:
    """Unfold RFC 5545 folded lines (CRLF/LF followed by a single space or tab)."""
    normalized = re.sub(r"\r+\n|\r", "\n", text)
    raw_lines = normalized.split("\n")
    out: list[str] = []
    for line in raw_lines:
        if line and line[0] in (" ", "\t") and out:
            out[-1] += line[1:]
        else:
            out.append(line)
    return out


def _extract_ics_person_label(params_str: str, val_str: str) -> tuple[str | None, str | None]:
    cn_match = _ICS_CN_RE.search(params_str)
    cn = cn_match.group(1).strip().strip('"') if cn_match else None
    mail_match = _ICS_MAILTO_RE.search(val_str)
    email = mail_match.group(1).strip() if mail_match else None
    if cn and "@" not in cn:
        return cn, email
    return email or cn, email


class IcsCalendarExtractor(BaseExtractor):
    """Parses RFC 5545 iCalendar (.ics/.ical) files into searchable calendar events with people, dates, and travel-booking metadata."""

    name = "ics_calendar"
    priority = 18

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        if path.suffix.lower() in (".ics", ".ical"):
            return True
        head = sniff_bytes.decode("utf-8", errors="ignore").upper()
        return "BEGIN:VCALENDAR" in head and "BEGIN:VEVENT" in head

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        raw_text = decode_bytes(read_bounded_bytes(path, limit=64_000_000))
        lines = _unfold_ics_lines(raw_text)

        cal_name: str | None = None
        prodid: str | None = None
        events: list[dict[str, Any]] = []
        cur: dict[str, Any] | None = None

        for line in lines:
            stripped = line.strip()
            if not stripped:
                continue
            upper = stripped.upper()
            if upper == "BEGIN:VEVENT":
                cur = {
                    "summary": "",
                    "dtstart": None,
                    "dtend": None,
                    "location": "",
                    "description": "",
                    "uid": "",
                    "status": "",
                    "geo": None,
                    "categories": [],
                    "people": [],
                }
                continue
            if upper == "END:VEVENT":
                if cur is not None:
                    events.append(cur)
                    cur = None
                continue

            if ":" not in line:
                continue
            left, value = line.split(":", 1)
            prop_parts = left.split(";")
            prop_name = prop_parts[0].strip().upper()
            params_str = ";".join(prop_parts[1:])

            if cur is None:
                if prop_name == "X-WR-CALNAME" and not cal_name:
                    cal_name = _unescape_ics(value)
                elif prop_name == "PRODID" and not prodid:
                    prodid = value.strip()
                continue

            if prop_name == "SUMMARY":
                cur["summary"] = _unescape_ics(value)
            elif prop_name == "DTSTART":
                cur["dtstart"] = _parse_ics_datetime(value)
            elif prop_name == "DTEND":
                cur["dtend"] = _parse_ics_datetime(value)
            elif prop_name == "LOCATION":
                cur["location"] = _unescape_ics(value)
            elif prop_name == "DESCRIPTION":
                cur["description"] = _unescape_ics(value)
            elif prop_name == "UID":
                cur["uid"] = value.strip()
            elif prop_name == "STATUS":
                cur["status"] = value.strip().upper()
            elif prop_name == "CATEGORIES":
                for cat in value.split(","):
                    c = _unescape_ics(cat)
                    if c:
                        cur["categories"].append(c)
            elif prop_name == "GEO":
                parts = value.strip().split(";")
                if len(parts) == 2:
                    try:
                        lat, lon = float(parts[0]), float(parts[1])
                        if -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0:
                            cur["geo"] = (lat, lon)
                    except ValueError:
                        pass
            elif prop_name in ("ORGANIZER", "ATTENDEE"):
                label, email = _extract_ics_person_label(params_str, value)
                if label:
                    cur["people"].append(
                        {
                            "label": label,
                            "email": email,
                            "role": "organizer" if prop_name == "ORGANIZER" else "attendee",
                        }
                    )

        def _build_event_fields(ev: dict[str, Any], idx: int) -> dict[str, Any]:
            title = ev["summary"] or f"Calendar Event #{idx + 1}"
            start_iso = ev["dtstart"]
            end_iso = ev["dtend"]
            loc_str = ev["location"]
            desc = ev["description"]
            combined_text = f"{title}\n{loc_str}\n{desc}"
            is_travel = bool(_ICS_TRAVEL_RE.search(combined_text))

            body_lines = [title]
            if start_iso:
                when = f"{start_iso} → {end_iso}" if end_iso and end_iso != start_iso else start_iso
                body_lines.append(f"When: {when}")
            if loc_str:
                body_lines.append(f"Location: {loc_str}")
            if ev["people"]:
                attendee_names = list(dict.fromkeys(p["label"] for p in ev["people"]))
                body_lines.append(f"Participants: {', '.join(attendee_names[:15])}")
            if desc:
                body_lines.append("")
                body_lines.append(desc[:12000])
            text_body = "\n".join(body_lines)

            ev_dates: list[ExtractedDate] = []
            if start_iso:
                ev_dates.append(ExtractedDate(date_value=start_iso, date_type="created", source="export"))
            if end_iso and end_iso != start_iso:
                ev_dates.append(ExtractedDate(date_value=end_iso, date_type="created", source="export"))

            ev_tags: list[ExtractedTag] = [
                ExtractedTag(tag_type="keyword", value="calendar", source="export"),
            ]
            if is_travel:
                ev_tags.append(ExtractedTag(tag_type="keyword", value="travel-booking", source="export"))
            for cat in ev["categories"][:8]:
                ev_tags.append(ExtractedTag(tag_type="keyword", value=cat, source="export"))
            seen_people: set[str] = set()
            for p in ev["people"][:20]:
                norm = p["label"].lower()
                if norm in seen_people:
                    continue
                seen_people.add(norm)
                ev_tags.append(ExtractedTag(tag_type="person", value=p["label"], source="export"))

            ev_locs: list[ExtractedLocation] = []
            if ev["geo"] is not None:
                lat, lon = ev["geo"]
                geo = resolve_coordinates(lat, lon)
                ev_locs.append(
                    ExtractedLocation(
                        latitude=round(lat, 6),
                        longitude=round(lon, 6),
                        country=geo.country,
                        region=geo.region,
                        city=geo.city,
                        place_label=loc_str or geo.place_label,
                        visited_at=start_iso,
                        visited_end_at=end_iso,
                        location_kind="visit",
                        source="ics_calendar",
                        verified=False,
                    )
                )

            return {
                "title": title,
                "start_iso": start_iso,
                "end_iso": end_iso,
                "loc_str": loc_str,
                "is_travel": is_travel,
                "text_body": text_body,
                "dates": ev_dates,
                "tags": ev_tags,
                "locations": ev_locs,
            }

        # Single-event .ics file (e.g., individual invite or flight booking)
        if len(events) == 1:
            fields = _build_event_fields(events[0], 0)
            return ExtractionResult(
                extractor_name=self.name,
                extraction_status="ready",
                title=fields["title"],
                mime_type="text/calendar",
                content_type="note",
                source_platform="ics_calendar",
                suggested_domain="Location" if fields["is_travel"] else "Personal",
                primary_date=fields["start_iso"],
                primary_date_type="created" if fields["start_iso"] else None,
                metadata={
                    "file_type": path.suffix.lower() or ".ics",
                    "event_kind": "calendar_event",
                    "calendar_name": cal_name or path.stem,
                    "calendar_producer": prodid or "",
                    "event_count": 1,
                    "dtstart": fields["start_iso"],
                    "dtend": fields["end_iso"],
                    "event_location": fields["loc_str"],
                    "is_travel_booking": fields["is_travel"],
                    "uid": events[0]["uid"],
                },
                chunks=[ExtractedChunk(locator="Calendar Event", text=fields["text_body"])],
                dates=fields["dates"],
                tags=fields["tags"],
                locations=fields["locations"],
            )

        # Multi-event calendar export -> container + per-event sub-items
        max_events = 5000
        sub_items: list[ExtractedSubItem] = []
        all_dates: list[str] = []
        travel_count = 0
        summary_lines: list[str] = []

        for idx, ev in enumerate(events[:max_events]):
            fields = _build_event_fields(ev, idx)
            if fields["start_iso"]:
                all_dates.append(fields["start_iso"])
            if fields["is_travel"]:
                travel_count += 1
            sub_key = ev["uid"] or f"vevent-{idx + 1}"
            sub_items.append(
                ExtractedSubItem(
                    sub_id=f"ics:{sub_key}:{idx}",
                    title=fields["title"],
                    content_type="note",
                    source_platform="ics_calendar",
                    suggested_domain="Location" if fields["is_travel"] else "Personal",
                    primary_date=fields["start_iso"],
                    primary_date_type="created" if fields["start_iso"] else None,
                    metadata={
                        "event_kind": "calendar_event",
                        "calendar_name": cal_name or path.stem,
                        "dtstart": fields["start_iso"],
                        "dtend": fields["end_iso"],
                        "event_location": fields["loc_str"],
                        "is_travel_booking": fields["is_travel"],
                        "uid": ev["uid"],
                        "status": ev["status"],
                    },
                    chunks=[ExtractedChunk(locator="Calendar Event", text=fields["text_body"])],
                    dates=fields["dates"],
                    tags=fields["tags"],
                    locations=fields["locations"],
                )
            )
            if len(summary_lines) < 200:
                date_prefix = fields["start_iso"][:10] if fields["start_iso"] else "Undated"
                loc_suffix = f" ({fields['loc_str']})" if fields["loc_str"] else ""
                summary_lines.append(f"{date_prefix} — {fields['title']}{loc_suffix}")

        sorted_dates = sorted(set(all_dates))
        chunks = [
            ExtractedChunk(
                locator="Calendar Summary",
                text=(
                    f"Calendar: {cal_name or path.stem}\n"
                    f"Events indexed: {len(sub_items)}"
                    + (f" (capped from {len(events)})" if len(events) > max_events else "")
                    + (f"\nTravel/booking events detected: {travel_count}" if travel_count else "")
                    + ("\n\n" + "\n".join(summary_lines[:60]) if summary_lines else "")
                ),
            )
        ]

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=cal_name or path.stem,
            mime_type="text/calendar",
            content_type="note",
            source_platform="ics_calendar",
            suggested_domain="Personal",
            primary_date=sorted_dates[0] if sorted_dates else None,
            primary_date_type="created" if sorted_dates else None,
            metadata={
                "file_type": path.suffix.lower() or ".ics",
                "event_kind": "calendar_bundle",
                "calendar_name": cal_name or path.stem,
                "calendar_producer": prodid or "",
                "event_count": len(events),
                "indexed_events": len(sub_items),
                "travel_booking_count": travel_count,
                "date_range": [sorted_dates[0], sorted_dates[-1]] if sorted_dates else [],
            },
            chunks=chunks,
            dates=[ExtractedDate(date_value=d, date_type="created", source="export") for d in sorted_dates[:200]],
            tags=[ExtractedTag(tag_type="keyword", value="calendar", source="export")],
            sub_items=sub_items,
        )


class GpxTrackExtractor(BaseExtractor):
    """Parses GPX 1.0/1.1 GPS track, route, and waypoint files (.gpx) into Map tracks, locations, and summaries."""

    name = "gpx_track"
    priority = 15

    def can_handle(self, path: Path, sniff_bytes: bytes) -> bool:
        if path.suffix.lower() == ".gpx":
            return True
        head = sniff_bytes.decode("utf-8", errors="ignore").lower()
        return "<gpx" in head and ("<trk" in head or "<wpt" in head or "<rte" in head)

    def extract(self, path: Path, *, use_exiftool: bool = True) -> ExtractionResult:
        raw = read_bounded_bytes(path, limit=64_000_000)
        root = SafeET.fromstring(raw)

        creator = (root.attrib.get("creator") or "").strip()
        meta_name: str | None = None
        meta_desc: str | None = None
        meta_time: str | None = None

        for child in root:
            local = child.tag.rsplit("}", 1)[-1].lower()
            if local == "metadata":
                for mc in child:
                    mlocal = mc.tag.rsplit("}", 1)[-1].lower()
                    if mlocal == "name" and mc.text and mc.text.strip():
                        meta_name = mc.text.strip()
                    elif mlocal == "desc" and mc.text and mc.text.strip():
                        meta_desc = mc.text.strip()
                    elif mlocal == "time" and mc.text and mc.text.strip():
                        meta_time = _clean_iso_timestamp(mc.text.strip())

        locations: list[ExtractedLocation] = []
        track_points: list[ExtractedTrackPoint] = []
        dates_set: list[str] = []
        summary_lines: list[str] = []
        track_names: list[str] = []
        activity_types: list[str] = []
        total_distance_m = 0.0
        elevation_gain_m = 0.0
        track_idx = 0
        waypoint_count = 0

        if meta_time:
            dates_set.append(meta_time)

        def _parse_pt(el: Any) -> tuple[float, float, float | None, str | None, str | None, str | None] | None:
            try:
                lat = float(el.attrib["lat"])
                lon = float(el.attrib["lon"])
            except (KeyError, ValueError, TypeError):
                return None
            if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
                return None
            ele: float | None = None
            ts: str | None = None
            name: str | None = None
            desc: str | None = None
            for sub in el:
                slocal = sub.tag.rsplit("}", 1)[-1].lower()
                if slocal == "ele" and sub.text:
                    try:
                        ele = float(sub.text.strip())
                    except ValueError:
                        pass
                elif slocal == "time" and sub.text:
                    ts = _clean_iso_timestamp(sub.text.strip())
                elif slocal == "name" and sub.text and sub.text.strip():
                    name = sub.text.strip()
                elif slocal == "desc" and sub.text and sub.text.strip():
                    desc = sub.text.strip()
            return lat, lon, ele, ts, name, desc

        # 1. Waypoints (<wpt>)
        for child in root:
            local = child.tag.rsplit("}", 1)[-1].lower()
            if local == "wpt":
                parsed = _parse_pt(child)
                if parsed is None:
                    continue
                lat, lon, _ele, ts, wname, wdesc = parsed
                geo = resolve_coordinates(lat, lon)
                label = wname or geo.place_label
                locations.append(
                    ExtractedLocation(
                        latitude=round(lat, 6),
                        longitude=round(lon, 6),
                        country=geo.country,
                        region=geo.region,
                        city=geo.city,
                        place_label=label,
                        visited_at=ts,
                        location_kind="visit",
                        metadata={"description": wdesc} if wdesc else {},
                        source="gpx",
                        verified=False,
                    )
                )
                waypoint_count += 1
                if ts:
                    dates_set.append(ts)
                summary_lines.append(
                    " — ".join(filter(None, [ts[:10] if ts else None, f"Waypoint: {label}", geo.country]))
                )

            # 2. Tracks (<trk> -> <trkseg> -> <trkpt>)
            elif local == "trk":
                trk_name: str | None = None
                trk_type: str | None = None
                trk_pts: list[tuple[float, float, float | None, str | None]] = []

                for tc in child:
                    tlocal = tc.tag.rsplit("}", 1)[-1].lower()
                    if tlocal == "name" and tc.text and tc.text.strip():
                        trk_name = tc.text.strip()
                    elif tlocal == "type" and tc.text and tc.text.strip():
                        trk_type = tc.text.strip()
                    elif tlocal == "trkseg":
                        seg_added = False
                        for pt_el in tc:
                            if pt_el.tag.rsplit("}", 1)[-1].lower() != "trkpt":
                                continue
                            parsed = _parse_pt(pt_el)
                            if parsed is None:
                                continue
                            lat, lon, ele, ts, _, _ = parsed
                            trk_pts.append((lat, lon, ele, ts))
                            track_points.append(
                                ExtractedTrackPoint(
                                    latitude=round(lat, 6),
                                    longitude=round(lon, 6),
                                    altitude=round(ele, 2) if ele is not None else None,
                                    recorded_at=ts,
                                    track_index=track_idx,
                                    source="gpx",
                                )
                            )
                            if ts:
                                dates_set.append(ts)
                            seg_added = True
                        if seg_added:
                            track_idx += 1

                if trk_name:
                    track_names.append(trk_name)
                if trk_type:
                    activity_types.append(trk_type)

                if trk_pts:
                    seg_dist = 0.0
                    seg_gain = 0.0
                    for i in range(1, len(trk_pts)):
                        p0, p1 = trk_pts[i - 1], trk_pts[i]
                        seg_dist += _haversine_m(p0[0], p0[1], p1[0], p1[1])
                        if p0[2] is not None and p1[2] is not None and p1[2] > p0[2]:
                            seg_gain += p1[2] - p0[2]
                    total_distance_m += seg_dist
                    elevation_gain_m += seg_gain

                    first_pt = trk_pts[0]
                    last_pt = trk_pts[-1]
                    start_geo = resolve_coordinates(first_pt[0], first_pt[1])
                    end_geo = resolve_coordinates(last_pt[0], last_pt[1])
                    label = trk_name or start_geo.place_label
                    locations.append(
                        ExtractedLocation(
                            latitude=round(first_pt[0], 6),
                            longitude=round(first_pt[1], 6),
                            country=start_geo.country,
                            region=start_geo.region,
                            city=start_geo.city,
                            place_label=label,
                            visited_at=first_pt[3] or meta_time,
                            visited_end_at=last_pt[3],
                            location_kind="activity",
                            end_latitude=round(last_pt[0], 6),
                            end_longitude=round(last_pt[1], 6),
                            activity_type=trk_type or "GPX Track",
                            distance_meters=round(seg_dist, 1),
                            metadata={
                                "elevation_gain_m": round(seg_gain, 1),
                                "end_place": end_geo.place_label,
                                "points_count": len(trk_pts),
                            },
                            source="gpx",
                            verified=False,
                        )
                    )
                    km = seg_dist / 1000.0
                    summary_lines.append(
                        " — ".join(
                            filter(
                                None,
                                [
                                    (first_pt[3] or meta_time or "")[:10] or None,
                                    label,
                                    f"{km:.2f} km",
                                    f"+{round(seg_gain)}m elev" if seg_gain >= 1 else None,
                                    start_geo.country,
                                ],
                            )
                        )
                    )

            # 3. Routes (<rte> -> <rtept>)
            elif local == "rte":
                rte_name: str | None = None
                rte_pts: list[tuple[float, float, float | None, str | None]] = []
                for rc in child:
                    rlocal = rc.tag.rsplit("}", 1)[-1].lower()
                    if rlocal == "name" and rc.text and rc.text.strip():
                        rte_name = rc.text.strip()
                    elif rlocal == "rtept":
                        parsed = _parse_pt(rc)
                        if parsed is None:
                            continue
                        lat, lon, ele, ts, _, _ = parsed
                        rte_pts.append((lat, lon, ele, ts))
                        track_points.append(
                            ExtractedTrackPoint(
                                latitude=round(lat, 6),
                                longitude=round(lon, 6),
                                altitude=round(ele, 2) if ele is not None else None,
                                recorded_at=ts,
                                track_index=track_idx,
                                source="gpx",
                            )
                        )
                        if ts:
                            dates_set.append(ts)
                if rte_pts:
                    track_idx += 1
                    first_pt, last_pt = rte_pts[0], rte_pts[-1]
                    start_geo = resolve_coordinates(first_pt[0], first_pt[1])
                    locations.append(
                        ExtractedLocation(
                            latitude=round(first_pt[0], 6),
                            longitude=round(first_pt[1], 6),
                            country=start_geo.country,
                            region=start_geo.region,
                            city=start_geo.city,
                            place_label=rte_name or start_geo.place_label,
                            visited_at=first_pt[3] or meta_time,
                            visited_end_at=last_pt[3],
                            location_kind="activity",
                            end_latitude=round(last_pt[0], 6),
                            end_longitude=round(last_pt[1], 6),
                            activity_type="GPX Route",
                            source="gpx",
                            verified=False,
                        )
                    )

        unique_dates = sorted(set(dates_set))
        duration_seconds: float | None = None
        if len(unique_dates) >= 2:
            try:
                t0 = datetime.fromisoformat(unique_dates[0].replace("Z", "+00:00"))
                t1 = datetime.fromisoformat(unique_dates[-1].replace("Z", "+00:00"))
                diff = (t1 - t0).total_seconds()
                if diff > 0:
                    duration_seconds = round(diff, 1)
            except ValueError:
                pass

        title = meta_name or (track_names[0] if track_names else path.stem)
        header_lines = [
            f"GPX Track: {title}",
            f"Distance: {total_distance_m / 1000.0:.2f} km ({total_distance_m / 1609.344:.2f} mi)",
        ]
        if elevation_gain_m >= 1:
            header_lines.append(f"Elevation Gain: +{round(elevation_gain_m)} m")
        if creator:
            header_lines.append(f"Recorded with: {creator}")
        if meta_desc:
            header_lines.append(meta_desc)
        if summary_lines:
            header_lines.append("")
            header_lines.extend(summary_lines[:100])

        tags: list[ExtractedTag] = [ExtractedTag(tag_type="keyword", value="gpx", source="export")]
        for at in list(dict.fromkeys(activity_types))[:5]:
            tags.append(ExtractedTag(tag_type="keyword", value=at.lower(), source="export"))

        return ExtractionResult(
            extractor_name=self.name,
            extraction_status="ready",
            title=title,
            mime_type="application/gpx+xml",
            content_type="location_history",
            source_platform="gpx",
            suggested_domain="Location",
            primary_date=unique_dates[0] if unique_dates else None,
            primary_date_type="captured" if unique_dates else None,
            duration_seconds=duration_seconds,
            metadata={
                "file_type": ".gpx",
                "creator": creator,
                "track_count": track_idx,
                "track_points": len(track_points),
                "waypoints": waypoint_count,
                "distance_meters": round(total_distance_m, 1),
                "elevation_gain_m": round(elevation_gain_m, 1),
                "activity_types": list(dict.fromkeys(activity_types)),
                "date_range": [unique_dates[0], unique_dates[-1]] if unique_dates else [],
            },
            chunks=[ExtractedChunk(locator="GPX Summary", text="\n".join(header_lines))],
            dates=[ExtractedDate(date_value=d, date_type="captured", source="export") for d in unique_dates[:500]],
            tags=tags,
            locations=locations,
            track_points=track_points,
        )
