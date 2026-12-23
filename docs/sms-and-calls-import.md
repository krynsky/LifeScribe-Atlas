# SMS Backup & Restore and Call Log Import Guide

This document records the real-world archive analysis of `D:\My Data\Archive\SMS & Calls` and documents how LifeScribe Atlas's streaming `SmsBackupExtractor` (`backend/src/lifescribe/extractors/sms_backup.py`) imports multi-gigabyte SMS/MMS/RCS and Call Log XML exports cleanly.

---

## 1. Archive Folder Inventory (`D:\My Data\Archive\SMS & Calls`)

| File / Folder | Size | Contents | Date Range | Notes |
|---|---:|---|---|---|
| `SMS - SMS Backup & Restore - 2015-10-21 to 2017-10-18.xml` | 2.88 MB | 9,550 SMS (0 MMS) | 2015-10-21 → 2017-10-19 | Pure text SMS backup, 0 MB media. |
| `SMS - SMS Backup & Restore - 2017-10-18 to 2026-11-24.xml` | **11.74 GiB** (12.61 GB) | **89,515 messages** (35,932 SMS + 53,583 MMS/RCS) | 2017-10-18 → 2026-11-24 | **99.2%** of the file (11.64 GiB base64) is embedded MMS/RCS photos & videos; all text combined is only **8.15 MB**. |
| `SMS - SMS Backup & Restore - 2024-11-13 to 2025-10-05 (Delta).xml` | 34.15 MB | 133 messages (2 SMS + 131 MMS), 33.93 MB base64 media | 2024-11-14 → 2025-10-06 | **Not a duplicate!** Cross-checking against the 11.74 GiB file confirmed only **6 / 133** overlap; **127 messages** (2 SMS + 125 MMS) are unique to this delta file and should be kept. |
| `Calls - SMS Backup & Restore - 2015-11-06 to 2026-11-24.xml` | 1.06 MB | 3,815 call records | 2015-11-06 → 2026-11-24 | Merged deduplicated call log; supported natively by `SmsBackupExtractor`. |
| `Google Voice - Google Takeout - 2009-07-27 to 2022-05-23/` | ~39.6 MB | 1,857 `.html` (8.34 MB), 642 `.mp3` voicemails/recordings (31.29 MB), 1 `.vcf` | 2009-07-27 → 2022-05-23 | Indexed by existing HTML, Audio metadata, and vCard extractors (separate from SMS Backup & Restore XML). |

---

## 2. Deep Analysis of the 11.74 GiB SMS/MMS Backup

### Why the File Is So Large
SMS Backup & Restore embeds every MMS/RCS attachment inline as a base64-encoded `data="..."` attribute inside `<part>` elements:

* **All text across 89,515 messages:** **8.15 MB** (1.95 MB SMS + 6.20 MB MMS/RCS)
* **Embedded base64 media in XML:** **11.64 GiB** (**99.2%** of file size) → **~8.73 GiB** decoded binary:
  * **Videos (458 files, 3.57 GiB decoded):** 287 `video/mp4` (3.45 GiB, with individual RCS videos up to 422 MB, 200 MB, and 170 MB), 167 `video/3gpp`, 2 `video/mpeg`, 2 `video/quicktime`
  * **Images & GIFs (6,061 files, 5.35 GiB decoded):** 3,621 `image/jpeg` (2.56 GiB), 1,301 `image/png` (1.25 GiB), 691 `image/heic` (1.18 GiB), 446 `image/gif` (350 MB), 3 other
  * **Documents & Audio (74 files, ~28.3 MB decoded):** 14 PDFs (22.5 MB), 54 vCards (5.7 MB), 4 `audio/amr`, 2 DOCX

### Growth of MMS / RCS Over Time
| Year | SMS | MMS / RCS | Decoded Media |
|---|---:|---:|---:|
| 2017 | 1,373 | 0 | 0 MB |
| 2018 | 5,813 | 0 | 0 MB |
| 2019 | 4,137 | 0 | 0 MB |
| 2020 | 3,090 | 0 | 0 MB |
| 2021 | 3,432 | 1,197 | 136 MB |
| 2022 | 4,521 | 5,581 | 495 MB |
| 2023 | 4,757 | 4,631 | 385 MB |
| 2024 | 6,109 | 10,669 | 1,302 MB |
| 2025 | 1,551 | 14,812 | 3,166 MB |
| 2026 | 1,149 | 16,693 | 3,458 MB |

Because Google Messages stores modern RCS messages as `<mms>` elements, any parser that only reads `<sms>` misses **60% of the archive overall** and **over 90% of 2025–2026 messages**.

### RCS Group Chat & Contact Quirks
1. **Opaque RCS group addresses:** Google Messages exports RCS group chats with `contact_name="(Unknown)"` and a base32-like address (`d4vtcobr...@rcs.google.com`). However:
   * The human-readable **group title** is embedded inside the `tr_id="proto:<base64>"` protobuf payload.
   * Individual **message senders** are stored in `<addrs><addr address="..." type="137"/></addrs>` (`type="137"` = `FROM`, `151` = `TO`, `130` = `BCC`/participants).
2. **Phone format variations:** The same person can appear as `8182661547` and `+18182661547` across SMS and MMS. Normalizing NANP 11-digit numbers (`1XXXXXXXXXX` → `XXXXXXXXXX`) merges all 1:1 SMS and MMS with the same contact into one unified conversation.
3. **Long tail of noise:** Out of 1,704 unique addresses/threads, **923 threads have ≤ 3 messages** (649 have only 1 message), and **8,283 messages** come from short codes / automated senders (2FA codes, alerts, businesses).

---

## 3. How `SmsBackupExtractor` Imports These Files

`backend/src/lifescribe/extractors/sms_backup.py` replaces the legacy 32 MB DOM-loaded SMS parser with a streaming architecture designed for multi-gigabyte backups:

1. **Constant-Memory Streaming (`defusedxml.ElementTree.iterparse`):**
   * Streams `<sms>`, `<mms>`, `<part>`, `<addr>`, and `<call>` elements while calling `elem.clear()` immediately after each element.
   * Never decodes or stores base64 `data` blobs in SQLite. Only measures byte length to generate lightweight inline placeholders such as `[Photo: menu.jpg, 1.4 MB]` or `[Video: video000000.mp4, 56.3 MB]`.
   * Reference-in-place composite hashing in `scanner.py` handles files > 64 MB in milliseconds without copying the XML.
2. **Per-Conversation `ExtractedSubItem` Records:**
   * **Parent item:** Holds the file reference and an `SMS Backup Summary` (message counts, date range, skipped media stats, top conversations).
   * **Dedicated conversation sub-items** (`SMS — <Contact or Group Name>`): Created for every named contact, every group chat, and any unknown-number thread with ≥ 4 messages. 1:1 SMS and 1:1 MMS for the same contact are merged chronologically into one thread.
   * **RCS group resolution:** Decodes group titles from `tr_id="proto:..."` and resolves group senders via `<addr type="137">` using a phone-to-name table built from all 1:1 messages in the file.
   * **Noise roll-ups (zero data loss):**
     * Short-code / alphanumeric automated senders → rolled up into one `SMS — Automated & Short Codes` item (no `person` tags).
     * Small unknown-number threads (< 4 messages) → rolled up into one `SMS — Misc Unknown Numbers` item (still searchable via FTS5 without creating ~900 1-message items).
   * **Chat-bubble Reader compatibility:** Lines are formatted as `[YYYY-MM-DD HH:MM] Sender: message` (using `Me` for outgoing messages), which `web/src/lib/readerParser.ts` automatically parses into styled conversation bubbles under the **Texts** tab.
3. **Call Log XML (`<calls>`):**
   * Streams `<call>` records and groups them into clean yearly sub-items (`Call Log — YYYY`) with direction (`Incoming`, `Outgoing`, `Missed`, `Voicemail`, `Rejected`, `Blocked`), contact name, phone number, and formatted duration.

---

## 4. Google Voice Takeout Analysis & Extractor

### Folder Breakdown (`Google Voice - Google Takeout - 2009-07-27 to 2022-05-23`)
Google Takeout exports Google Voice in microformatted HTML (`haudio` / `hChatLog`) plus `.mp3` audio recordings and `.vcf` contacts. As of 2026, Google provides no native JSON export or public consumer API for Google Voice, making this Takeout format the best bulk archive available.

| Subfolder / File | Count & Size | Contents |
|---|---|---|
| `Voice\Calls\` | 2,257 files (34.44 MB) | 519 Voicemails (`.html` + paired `.mp3`), 1,101 Missed calls, 7 Placed, 1 Received, 13 Text threads, plus 97 unnamed/other logs (`2009 → 2022`), spanning **52 named contacts**. |
| `Voice\Spam\` | 237 files (4.27 MB) | 51 spam missed calls (`.html`) + 93 spam voicemails (`.html` + 93 `.mp3`), 0 named contacts. |
| `Voice\Greetings\` | 3 files (27 KB) | Recorded personal voicemail greetings (`.mp3`). |
| `Voice\Bills.html`, `Voice\Phones.vcf`, `archive_browser.html` | 3 files (0.89 MB) | Billing summary, phone vCard, and Takeout browser shell. |

### How `GoogleVoiceExtractor` Handles It (`backend/src/lifescribe/extractors/google_voice.py`)
* **Voicemails & Calls (`haudio`):** Extracts exact ISO `primary_date` (`abbr.published`), duration (`abbr.duration`), contact name + canonical phone, clean transcript (`span.full-text`), and links the sibling `.mp3` via `metadata.paired_audio_file`. Voicemails with transcripts are typed as `transcript`; calls and empty-transcript voicemails as `sms_log` (`source_platform = "google_voice"`).
* **Texts (`hChatLog`):** Formats each `<div class="message">` as `[YYYY-MM-DD HH:MM] Sender: text` so they render natively in the Reader's **Texts** chat-bubble view.
* **Spam hygiene:** Records inside `Voice\Spam\` (or labeled `Spam`) are tagged `Spam` without creating noisy `person` tags; unknown-number missed calls also skip auto-creating `person` tags.

---

## 5. Reference-in-Place Audio Playback & Phone-Number People Aliases

### Reference-in-Place MP3 Player
* Audio files (`.mp3`, `.wav`, `.m4a`, etc.) are **never copied** into SQLite or `data_dir`.
* `GET /api/items/{item_id}/audio` streams audio directly from its verified source root (with HTTP range seeking) for both standalone audio files (e.g. `Voice\Greetings\*.mp3`) and Google Voice voicemail `.html` items via their sibling `paired_audio_file`.
* Both **Reader** and **Item Inspector** render an inline HTML5 `<audio controls>` player whenever an item is audio or has a paired recording.

### Phone Numbers as People Directory Aliases
* `normalize_identity_value("phone", ...)` in `profile.py` normalizes 10-digit and `1`-prefixed NANP numbers (`8182661547`, `18182661547`, `+18182661547`) to canonical `+18182661547`.
* `parse_raw_person_label()` in `people.py` parses `"Name <+1...>"` tags (just like `"Name <email>"`) to attach **both** the `name` and the `phone` alias to the same canonical person.
* Both `SmsBackupExtractor` (SMS/MMS/Calls) and `GoogleVoiceExtractor` emit `"Name <+1...>"` when named, and `"+1..."` for dedicated unknown-number threads/voicemails/texts so unknown numbers can be assigned or merged to people in the **People** UI.

---

## 6. Live Google Drive Backup (`G:\My Drive\SMS Backup Pixel 11`) & Import Recommendations

* **Live Drive backup comparison:** `G:\My Drive\SMS Backup Pixel 11\sms.xml` (11.85 GiB, `type="archive"`, 90,692 msgs through Dec 16, 2026) is a superset of the Nov 24 archive file (`89,515` msgs, same first message on Oct 18, 2017). Live `calls.xml` (0.71 MB, 2,283 calls) starts in Aug 2017 and is missing 2015–Aug 2017 compared to the merged archive `Calls` XML (3,815 calls).
* **Do NOT index both** the Nov 24 local archive and live Google Drive `sms.xml` simultaneously (would duplicate ~89,515 messages), and **do NOT watch live `G:\My Drive\SMS Backup Pixel 11\sms.xml`** (daily 12 GB rewrites would trigger daily full re-streaming and re-embedding).
* **Recommended workflow:**
  * Index `D:\My Data\Archive\SMS & Calls` (keeping the 2015–2017 SMS XML, the 2024–2025 Delta XML, the merged 2015–2026 Calls XML, and Google Voice Takeout).
  * Periodically (monthly/quarterly) copy `G:\My Drive\SMS Backup Pixel 11\sms.xml` over a single canonical local file (e.g., `SMS - SMS Backup & Restore - 2017-10-18 to Current.xml`) and rescan.
  * Keep embedded MMS media out of SQLite (inline `[Photo]` / `[Video]` placeholders preserve context while keeping DB text footprint ~15–20 MB).
