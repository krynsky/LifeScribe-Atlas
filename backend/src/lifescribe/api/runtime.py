"""Live application runtime container supporting hot storage switches, WAL-safe migrations, embeddings, and chat."""

from __future__ import annotations

import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

import httpx

from lifescribe.classify.ai_suggest import AIClassificationService
from lifescribe.config import (
    StorageConfig,
    close_file_loggers,
    configure_logging,
    migrate_data_dir,
    resolve_storage_config,
    switch_data_dir,
)
from lifescribe.db.connection import Database
from lifescribe.db.repositories.analytics import AnalyticsRepository
from lifescribe.db.repositories.career import CareerRepository
from lifescribe.db.repositories.chat import ChatRepository
from lifescribe.db.repositories.finance import FinanceRepository
from lifescribe.db.repositories.health import HealthRepository
from lifescribe.db.repositories.genealogy import GenealogyRepository
from lifescribe.db.repositories.items import ItemsRepository
from lifescribe.db.repositories.jobs import JobsRepository
from lifescribe.db.repositories.people import PeopleRepository
from lifescribe.db.repositories.profile import ProfileRepository
from lifescribe.db.repositories.rules import RulesRepository
from lifescribe.db.repositories.settings import SettingsRepository
from lifescribe.db.repositories.sources import SourcesRepository
from lifescribe.db.repositories.taxonomy import TaxonomyRepository
from lifescribe.enrich.worker import EnrichmentManager
from lifescribe.extractors.registry import ExtractorRegistry
from lifescribe.ingest.scanner import ScanManager
from lifescribe.ingest.watcher import FileWatcherManager
from lifescribe.llm.client import LLMClient
from lifescribe.llm.orchestrator import ChatOrchestrator
from lifescribe.search.embedder import EmbeddingManager
from lifescribe.search.hybrid import HybridSearchEngine
from lifescribe.tools.archive_tools import ArchiveToolService


class AppRuntime:
    """Holds live storage config, Database, ExtractorRegistry, ScanManager, Embedder, Hybrid Search, and Chat."""

    def __init__(
        self,
        explicit_data_dir: Path | str | None = None,
        bootstrap_path: Path | None = None,
        *,
        llm_transport: httpx.AsyncBaseTransport | None = None,
        embed_override: Callable[[list[str]], list[list[float]]] | None = None,
        transcribe_override: Callable[[Path], list[dict[str, Any]]] | None = None,
        ocr_override: Callable[[Path], list[tuple[int, str]]] | None = None,
        enable_watcher: bool = True,
        watch_debounce_override: float | None = None,
    ) -> None:
        self._lock = threading.RLock()
        self._bootstrap_path = bootstrap_path
        self._llm_transport = llm_transport
        self._embed_override = embed_override
        self._transcribe_override = transcribe_override
        self._ocr_override = ocr_override
        self._enable_watcher = enable_watcher
        self._watch_debounce_override = watch_debounce_override
        self._pre_demo_storage: StorageConfig | None = None
        self.registry = ExtractorRegistry()
        cfg = resolve_storage_config(explicit_data_dir=explicit_data_dir, bootstrap_path=bootstrap_path)
        self._init_services(cfg)

    def _init_services(self, cfg: StorageConfig) -> None:
        cfg.ensure_layout()
        configure_logging(cfg.logs_dir)
        self.storage = cfg
        self.db = Database(cfg.db_path, load_vec=True)
        self.sources = SourcesRepository(self.db)
        self.items = ItemsRepository(self.db)
        self.analytics = AnalyticsRepository(self.db)
        self.rules = RulesRepository(self.db)
        self.jobs = JobsRepository(self.db)
        self.profile = ProfileRepository(self.db)
        self.people = PeopleRepository(self.db)
        self.people.ensure_initial_sync()
        self.genealogy = GenealogyRepository(self.db, thumbnails_dir=cfg.thumbnails_dir)
        self.finance = FinanceRepository(self.db)
        self.career = CareerRepository(self.db)
        self.health = HealthRepository(self.db)
        self.settings = SettingsRepository(self.db)
        self.taxonomy = TaxonomyRepository(self.db, self.settings)
        self.taxonomy.ensure_domains_seeded()
        self.taxonomy.ensure_initial_sync()
        self.chat_repo = ChatRepository(self.db)
        self.scanner = ScanManager(cfg, self.db, registry=self.registry)
        self.watcher = FileWatcherManager(
            self.db,
            self.scanner,
            enabled=self._enable_watcher,
            debounce_override=self._watch_debounce_override,
        )
        self.llm = LLMClient(cfg, self.db, transport=self._llm_transport)
        self.embedder = EmbeddingManager(
            cfg,
            self.db,
            api_key_getter=self.llm.get_api_key,
            embed_override=self._embed_override,
        )
        self.hybrid = HybridSearchEngine(self.db, embedder=self.embedder)
        self.tools = ArchiveToolService(
            self.db,
            self.hybrid,
            items_repo=self.items,
            analytics_repo=self.analytics,
            finance_repo=self.finance,
            health_repo=self.health,
            genealogy_repo=self.genealogy,
            people_repo=self.people,
        )
        self.orchestrator = ChatOrchestrator(
            chat_repo=self.chat_repo,
            tools=self.tools,
            llm=self.llm,
            profile_repo=self.profile,
        )
        self.ai_triage = AIClassificationService(self.db, self.llm)
        self.enrichment = EnrichmentManager(
            cfg,
            self.db,
            api_key_getter=self.llm.get_api_key,
            transcribe_override=self._transcribe_override,
            ocr_override=self._ocr_override,
        )

    def _pause_all_workers(self) -> None:
        if getattr(self, "watcher", None) is not None:
            self.watcher.pause()
        if getattr(self, "scanner", None) is not None:
            self.scanner.pause()
        if getattr(self, "embedder", None) is not None:
            self.embedder.pause()
        if getattr(self, "enrichment", None) is not None:
            self.enrichment.pause()

    def _resume_all_workers(self) -> None:
        if getattr(self, "scanner", None) is not None:
            self.scanner.resume()
        if getattr(self, "watcher", None) is not None:
            self.watcher.resume()
        if getattr(self, "embedder", None) is not None:
            self.embedder.resume()
        if getattr(self, "enrichment", None) is not None:
            self.enrichment.resume()

    def reload_storage(self, new_cfg: StorageConfig) -> None:
        with self._lock:
            if getattr(self, "watcher", None) is not None:
                self.watcher.close()
            if getattr(self, "enrichment", None) is not None:
                self.enrichment.close()
            if getattr(self, "embedder", None) is not None:
                self.embedder.close()
            if getattr(self, "scanner", None) is not None:
                self.scanner.close()
            close_file_loggers()
            self._init_services(new_cfg)

    def demo_archive_dir(self) -> Path:
        """Isolated directory for the in-app Alicia Smith sample archive (never touches real archive)."""
        return (self.storage.bootstrap_path.parent / "demo-archive-alicia").resolve()

    def is_demo_active(self) -> bool:
        return self._pre_demo_storage is not None or self.storage.source == "demo"

    def demo_status(self) -> dict[str, Any]:
        demo_dir = self.demo_archive_dir()
        return {
            "is_demo_active": self.is_demo_active(),
            "demo_dir": str(demo_dir),
            "saved_user_dir": str(self._pre_demo_storage.data_dir) if self._pre_demo_storage else None,
            "demo_ready": (demo_dir / "archive.sqlite3").is_file(),
            "persona_name": "Alicia Smith",
        }

    def enter_demo_archive(self) -> StorageConfig:
        """Load the isolated Alicia Smith sample archive without altering bootstrap.json or user data."""
        from lifescribe.demo.seed import ensure_demo_archive

        with self._lock:
            if self.is_demo_active():
                return self.storage
            demo_dir = ensure_demo_archive(self.demo_archive_dir())
            self._pre_demo_storage = self.storage
            demo_cfg = StorageConfig(
                data_dir=demo_dir,
                source="demo",
                needs_setup=False,
                bootstrap_path=self.storage.bootstrap_path,
                env_override=self.storage.env_override,
            )
            self.reload_storage(demo_cfg)
            return self.storage

    def exit_demo_archive(self) -> StorageConfig:
        """Return from the isolated Alicia Smith sample archive back to the user's real archive."""
        with self._lock:
            target_cfg = self._pre_demo_storage or resolve_storage_config(bootstrap_path=self._bootstrap_path)
            self._pre_demo_storage = None
            self.reload_storage(target_cfg)
            return self.storage

    def switch_storage(self, target_dir: str | Path) -> StorageConfig:
        with self._lock:
            self._pre_demo_storage = None
            new_cfg = switch_data_dir(target_dir, bootstrap_path=self._bootstrap_path)
            self.reload_storage(new_cfg)
            return self.storage

    def migrate_storage(self, target_dir: str | Path) -> tuple[StorageConfig, dict[str, Any]]:
        with self._lock:
            new_cfg, summary = migrate_data_dir(
                self.storage,
                target_dir,
                pause_workers=self._pause_all_workers,
                resume_workers=self._resume_all_workers,
                bootstrap_path=self._bootstrap_path,
            )
            self.reload_storage(new_cfg)
            return self.storage, summary

    def close(self) -> None:
        with self._lock:
            if getattr(self, "watcher", None) is not None:
                self.watcher.close()
            if getattr(self, "enrichment", None) is not None:
                self.enrichment.close()
            if getattr(self, "embedder", None) is not None:
                self.embedder.close()
            if getattr(self, "scanner", None) is not None:
                self.scanner.close()
            close_file_loggers()
