"""Async OpenAI-compatible LLM client with SSE streaming, reasoning deltas, tool calls, keyring, and privacy gate."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import time
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any

import httpx

from lifescribe.config import StorageConfig
from lifescribe.db.connection import Database
from lifescribe.db.repositories.settings import SettingsRepository
from lifescribe.llm.privacy import ValidatedEndpoint, validate_endpoint

logger = logging.getLogger(__name__)

LLM_SETTINGS_KEY = "llm_config"
LLM_PROVIDERS_KEY = "llm_providers"
VALID_PROVIDERS = ("none", "unsloth", "ollama", "lmstudio", "openai", "github_models", "custom")
SAVED_PROVIDER_TYPES = ("unsloth", "ollama", "lmstudio", "openai", "github_models", "custom")

PROVIDER_DEFAULT_LABELS: dict[str, str] = {
    "unsloth": "Unsloth Studio",
    "ollama": "Ollama (Local)",
    "lmstudio": "LM Studio",
    "openai": "OpenAI",
    "github_models": "GitHub Models",
    "custom": "Custom OpenAI-Compatible",
}

DEFAULT_LLM_CONFIG: dict[str, Any] = {
    "provider": "none",
    "active_provider_id": None,
    "base_url": "http://127.0.0.1:11434/v1",
    "model": "",
    "allow_lan": True,
    "allow_cloud": False,
    "enable_tool_calling": True,
    "temperature": 0.15,
}


class LLMClientError(RuntimeError):
    def __init__(self, message: str, *, status_code: int | None = None, body: str = "") -> None:
        super().__init__(message)
        self.status_code = status_code
        self.body = body


def _extract_error_detail(raw_body: str) -> str:
    """Extract a concise human-readable message from an OpenAI-compatible HTTP error body."""
    text = (raw_body or "").strip()
    if not text:
        return ""
    try:
        parsed = json.loads(text)
    except ValueError:
        parsed = None
    if isinstance(parsed, dict):
        err = parsed.get("error")
        if isinstance(err, dict):
            msg = err.get("message") or err.get("detail")
            if isinstance(msg, str) and msg.strip():
                return msg.strip()[:400]
        elif isinstance(err, str) and err.strip():
            return err.strip()[:400]
        for key in ("detail", "message"):
            val = parsed.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()[:400]
    return " ".join(text.split())[:300]


def _format_http_error(status_code: int, raw_body: str) -> str:
    detail = _extract_error_detail(raw_body)
    if detail:
        return f"Model server returned HTTP {status_code}: {detail}"
    return f"Model server returned HTTP {status_code}"


def _is_no_model_loaded_error(status_code: int, raw_body: str) -> bool:
    if status_code != 400:
        return False
    low = (raw_body or "").lower()
    return "no model loaded" in low and ("/models/load" in low or "auto-switch" in low)


def _is_transient_local_reload_error(status_code: int, raw_body: str) -> bool:
    if status_code not in (502, 503):
        return False
    low = (raw_body or "").lower()
    return any(
        needle in low
        for needle in (
            "lost connection to the model server",
            "may have crashed",
            "reloading",
            "loading model",
            "model is loading",
        )
    )


@dataclass
class StreamDelta:
    content: str = ""
    reasoning: str = ""
    tool_calls: list[dict[str, Any]] = field(default_factory=list)
    finish_reason: str | None = None


class LLMClient:
    """Manages LLM provider configuration, OS keyring credentials, and async OpenAI-compatible calls."""

    def __init__(
        self,
        storage: StorageConfig,
        db: Database,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.storage = storage
        self.db = db
        self.settings_repo = SettingsRepository(db)
        self._transport = transport
        digest = hashlib.sha256(str(storage.data_dir.resolve()).encode("utf-8")).hexdigest()[:12]
        self._keyring_service = f"LifeScribeAtlas-{digest}"
        self._legacy_keyring_service = f"LifeScribeArchive-{digest}"
        self._memory_keys: dict[str, str] = {}
        self.key_storage = "OS credential store"

    def _key_account(self, provider_id: str | None = None) -> str:
        if provider_id and provider_id not in ("default", "none"):
            return f"provider:{provider_id}"
        return "llm_api_key"

    def get_api_key(self, provider_id: str | None = None) -> str:
        account = self._key_account(provider_id)
        if account in self._memory_keys:
            return self._memory_keys[account]
        try:
            import keyring

            val = (
                keyring.get_password(self._keyring_service, account)
                or keyring.get_password(self._legacy_keyring_service, account)
                or ""
            )
            if val:
                return val
        except Exception:
            pass
        # If checking the active provider without an explicit provider_id, check active_provider_id too
        if provider_id is None:
            active_id = self.get_config().get("active_provider_id")
            if active_id:
                return self.get_api_key(str(active_id))
        return ""

    def save_api_key(self, value: str, provider_id: str | None = None) -> None:
        account = self._key_account(provider_id)
        self._memory_keys[account] = value
        try:
            import keyring

            if value:
                keyring.set_password(self._keyring_service, account, value)
            else:
                for svc in (self._keyring_service, self._legacy_keyring_service):
                    try:
                        keyring.delete_password(svc, account)
                    except Exception:
                        if svc == self._keyring_service:
                            keyring.set_password(svc, account, "")
            self.key_storage = "OS credential store"
        except Exception:
            self.key_storage = "Session memory only"

    def get_config(self) -> dict[str, Any]:
        stored = self.settings_repo.get(LLM_SETTINGS_KEY)
        cfg = dict(DEFAULT_LLM_CONFIG)
        if isinstance(stored, dict):
            cfg.update(stored)
        return cfg

    def get_public_config(self) -> dict[str, Any]:
        cfg = self.get_config()
        active_id = cfg.get("active_provider_id")
        return {
            **cfg,
            "has_api_key": bool(self.get_api_key(active_id) or self.get_api_key()),
            "key_storage": self.key_storage,
        }

    def _raw_providers(self) -> list[dict[str, Any]]:
        stored = self.settings_repo.get(LLM_PROVIDERS_KEY)
        if isinstance(stored, list):
            return [dict(p) for p in stored if isinstance(p, dict) and p.get("id")]
        # Auto-seed from legacy single llm_config if user already configured one
        cfg = self.get_config()
        if cfg.get("provider") in SAVED_PROVIDER_TYPES and cfg.get("base_url"):
            pid = str(cfg.get("active_provider_id") or uuid.uuid4().hex[:12])
            seeded = {
                "id": pid,
                "display_name": PROVIDER_DEFAULT_LABELS.get(cfg["provider"], cfg["provider"]),
                "provider": cfg["provider"],
                "base_url": cfg["base_url"],
                "model": cfg.get("model", ""),
                "allow_lan": bool(cfg.get("allow_lan", True)),
                "allow_cloud": bool(cfg.get("allow_cloud", False)),
                "enable_tool_calling": bool(cfg.get("enable_tool_calling", True)),
                "temperature": float(cfg.get("temperature", 0.15)),
            }
            legacy_key = self.get_api_key("default")
            if legacy_key:
                self.save_api_key(legacy_key, pid)
            cfg["active_provider_id"] = pid
            self.settings_repo.set_many({LLM_PROVIDERS_KEY: [seeded], LLM_SETTINGS_KEY: cfg})
            return [seeded]
        return []

    def _public_provider(self, p: dict[str, Any], active_id: str | None) -> dict[str, Any]:
        try:
            ep = validate_endpoint(
                str(p.get("base_url") or ""),
                allow_lan=bool(p.get("allow_lan", True)),
                allow_cloud=bool(p.get("allow_cloud", False)),
            )
            locality = ep.locality
        except ValueError:
            locality = "restricted"
        return {
            **p,
            "locality": locality,
            "has_api_key": bool(self.get_api_key(p["id"])),
            "is_active": bool(active_id and p["id"] == active_id),
        }

    def list_providers(self) -> dict[str, Any]:
        cfg = self.get_config()
        active_id = cfg.get("active_provider_id") if cfg.get("provider") != "none" else None
        providers = self._raw_providers()
        return {
            "active_provider_id": active_id,
            "active_provider": cfg.get("provider", "none"),
            "active_model": cfg.get("model", ""),
            "key_storage": self.key_storage,
            "providers": [self._public_provider(p, active_id) for p in providers],
        }

    def get_provider(self, provider_id: str) -> dict[str, Any] | None:
        for p in self._raw_providers():
            if p["id"] == provider_id:
                return p
        return None

    def create_provider(self, data: dict[str, Any], *, set_active: bool = False) -> dict[str, Any]:
        ptype = str(data.get("provider") or "").strip()
        if ptype not in SAVED_PROVIDER_TYPES:
            raise ValueError(f"Unsupported provider type: {ptype}")
        base_url = str(data.get("base_url") or "").strip()
        allow_lan = bool(data.get("allow_lan", True))
        allow_cloud = bool(data.get("allow_cloud", False))
        validate_endpoint(base_url, allow_lan=allow_lan, allow_cloud=allow_cloud)

        temp = float(data.get("temperature", 0.15))
        if not (0.0 <= temp <= 2.0):
            raise ValueError("Temperature must be between 0.0 and 2.0.")

        pid = uuid.uuid4().hex[:12]
        entry = {
            "id": pid,
            "display_name": str(data.get("display_name") or "").strip() or PROVIDER_DEFAULT_LABELS.get(ptype, ptype),
            "provider": ptype,
            "base_url": base_url,
            "model": str(data.get("model") or "").strip(),
            "allow_lan": allow_lan,
            "allow_cloud": allow_cloud,
            "enable_tool_calling": bool(data.get("enable_tool_calling", True)),
            "temperature": temp,
        }
        providers = self._raw_providers()
        providers.append(entry)
        if data.get("api_key"):
            self.save_api_key(str(data["api_key"]).strip(), pid)
        self.settings_repo.set_many({LLM_PROVIDERS_KEY: providers})
        if set_active:
            self.activate_provider(pid)
        active_id = self.get_config().get("active_provider_id")
        return self._public_provider(entry, active_id)

    def update_provider(self, provider_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        providers = self._raw_providers()
        target_idx = next((i for i, p in enumerate(providers) if p["id"] == provider_id), None)
        if target_idx is None:
            raise ValueError(f"Saved provider '{provider_id}' not found.")
        prev = dict(providers[target_idx])
        updated = dict(prev)

        if "provider" in patch and patch["provider"] is not None:
            ptype = str(patch["provider"]).strip()
            if ptype not in SAVED_PROVIDER_TYPES:
                raise ValueError(f"Unsupported provider type: {ptype}")
            updated["provider"] = ptype
        if "display_name" in patch and patch["display_name"] is not None:
            updated["display_name"] = str(patch["display_name"]).strip() or prev["display_name"]
        if "base_url" in patch and patch["base_url"] is not None:
            updated["base_url"] = str(patch["base_url"]).strip()
        if "model" in patch and patch["model"] is not None:
            updated["model"] = str(patch["model"]).strip()
        for bkey in ("allow_lan", "allow_cloud", "enable_tool_calling"):
            if bkey in patch and patch[bkey] is not None:
                updated[bkey] = bool(patch[bkey])
        if "temperature" in patch and patch["temperature"] is not None:
            temp = float(patch["temperature"])
            if not (0.0 <= temp <= 2.0):
                raise ValueError("Temperature must be between 0.0 and 2.0.")
            updated["temperature"] = temp

        validate_endpoint(
            updated["base_url"],
            allow_lan=updated["allow_lan"],
            allow_cloud=updated["allow_cloud"],
        )

        if "api_key" in patch and patch["api_key"] is not None:
            self.save_api_key(str(patch["api_key"]).strip(), provider_id)
        elif prev["base_url"] != updated["base_url"]:
            self.save_api_key("", provider_id)

        providers[target_idx] = updated
        self.settings_repo.set_many({LLM_PROVIDERS_KEY: providers})

        cfg = self.get_config()
        if cfg.get("active_provider_id") == provider_id and cfg.get("provider") != "none":
            self.activate_provider(provider_id)
        return self._public_provider(updated, self.get_config().get("active_provider_id"))

    def delete_provider(self, provider_id: str) -> bool:
        providers = self._raw_providers()
        remaining = [p for p in providers if p["id"] != provider_id]
        if len(remaining) == len(providers):
            return False
        self.save_api_key("", provider_id)
        cfg = self.get_config()
        updates: dict[str, Any] = {LLM_PROVIDERS_KEY: remaining}
        if cfg.get("active_provider_id") == provider_id:
            cfg["provider"] = "none"
            cfg["active_provider_id"] = None
            cfg["model"] = ""
            updates[LLM_SETTINGS_KEY] = cfg
        self.settings_repo.set_many(updates)
        return True

    def activate_provider(self, provider_id: str | None, *, model: str | None = None) -> dict[str, Any]:
        if not provider_id or provider_id == "none":
            cfg = self.get_config()
            cfg["provider"] = "none"
            cfg["active_provider_id"] = None
            self.settings_repo.set_many({LLM_SETTINGS_KEY: cfg})
            return self.get_public_config()

        providers = self._raw_providers()
        target = next((p for p in providers if p["id"] == provider_id), None)
        if not target:
            raise ValueError(f"Saved provider '{provider_id}' not found.")

        use_model = model.strip() if (model is not None and model.strip()) else str(target.get("model") or "")
        if model is not None and model.strip() and model.strip() != target.get("model"):
            target["model"] = use_model
            self.settings_repo.set_many({LLM_PROVIDERS_KEY: providers})

        cfg = {
            "provider": target["provider"],
            "active_provider_id": target["id"],
            "base_url": target["base_url"],
            "model": use_model,
            "allow_lan": bool(target.get("allow_lan", True)),
            "allow_cloud": bool(target.get("allow_cloud", False)),
            "enable_tool_calling": bool(target.get("enable_tool_calling", True)),
            "temperature": float(target.get("temperature", 0.15)),
        }
        self.settings_repo.set_many({LLM_SETTINGS_KEY: cfg})
        return self.get_public_config()

    def resolve_runtime_config(
        self,
        *,
        provider_id: str | None = None,
        model: str | None = None,
    ) -> tuple[dict[str, Any], str | None]:
        """Resolve effective LLM config + keyring provider_id for a single request (supports per-turn override)."""
        if provider_id == "none":
            return ({**DEFAULT_LLM_CONFIG, "provider": "none", "active_provider_id": None, "model": ""}, None)
        if provider_id:
            saved = self.get_provider(provider_id)
            if not saved:
                raise ValueError(f"Saved provider '{provider_id}' not found.")
            cfg = dict(saved)
            if model and model.strip():
                cfg["model"] = model.strip()
            return (cfg, provider_id)
        cfg = self.get_config()
        if model and model.strip():
            cfg = {**cfg, "model": model.strip()}
        return (cfg, cfg.get("active_provider_id"))

    async def probe_provider_models(self, provider_id: str) -> dict[str, Any]:
        """Probe GET /models for a saved provider without throwing on offline servers (powers live status badges)."""
        p = self.get_provider(provider_id)
        if not p:
            raise ValueError(f"Saved provider '{provider_id}' not found.")
        try:
            ep = self._resolved_endpoint(p)
        except ValueError as exc:
            return {
                "provider_id": provider_id,
                "ok": False,
                "online": False,
                "locality": "restricted",
                "models": [],
                "error": str(exc),
            }
        try:
            async with self._make_async_client(timeout=6.0) as client:
                resp = await client.get(f"{ep.base_url}/models", headers=self._headers(provider_id=provider_id))
                resp.raise_for_status()
                payload = resp.json()
            raw_models = payload.get("data", []) if isinstance(payload, dict) else []
            models = sorted({str(m["id"]) for m in raw_models if isinstance(m, dict) and m.get("id")})
            reports_load_state = any(
                isinstance(m, dict) and ("loaded" in m or isinstance(m.get("status"), dict))
                for m in raw_models
            )
            loaded_models: list[str] | None = None
            if reports_load_state:
                loaded_models = sorted(
                    {
                        str(m["id"])
                        for m in raw_models
                        if isinstance(m, dict)
                        and m.get("id")
                        and (
                            m.get("loaded") is True
                            or (isinstance(m.get("status"), dict) and m["status"].get("value") == "loaded")
                        )
                    }
                )
            return {
                "provider_id": provider_id,
                "ok": True,
                "online": True,
                "locality": ep.locality,
                "models": models,
                "loaded_models": loaded_models,
                "error": None,
            }
        except (httpx.HTTPError, ValueError) as exc:
            return {
                "provider_id": provider_id,
                "ok": False,
                "online": False,
                "locality": ep.locality,
                "models": [],
                "error": f"{type(exc).__name__}: {exc}",
            }

    def save_config(self, patch: dict[str, Any]) -> dict[str, Any]:
        previous = self.get_config()
        cfg = dict(previous)
        provider = str(patch.get("provider", cfg["provider"])).strip()
        if provider not in VALID_PROVIDERS:
            raise ValueError(f"Unsupported LLM provider: {provider}")
        cfg["provider"] = provider

        for key in ("base_url", "model"):
            if key in patch and patch[key] is not None:
                cfg[key] = str(patch[key]).strip()
        for bkey in ("allow_lan", "allow_cloud", "enable_tool_calling"):
            if bkey in patch and patch[bkey] is not None:
                cfg[bkey] = bool(patch[bkey])
        if "temperature" in patch and patch["temperature"] is not None:
            temp = float(patch["temperature"])
            if not (0.0 <= temp <= 2.0):
                raise ValueError("Temperature must be between 0.0 and 2.0.")
            cfg["temperature"] = temp

        if provider != "none":
            validate_endpoint(
                cfg["base_url"],
                allow_lan=cfg["allow_lan"],
                allow_cloud=cfg["allow_cloud"],
            )

        # Prevent silently sending a stored key to a different base_url
        if "api_key" in patch and patch["api_key"] is not None:
            self.save_api_key(str(patch["api_key"]).strip())
        elif previous["base_url"] != cfg["base_url"]:
            self.save_api_key("")

        self.settings_repo.set_many({LLM_SETTINGS_KEY: cfg})
        return self.get_public_config()

    def _resolved_endpoint(self, cfg: dict[str, Any] | None = None) -> ValidatedEndpoint:
        c = cfg or self.get_config()
        if c["provider"] == "none":
            raise ValueError("No LLM provider configured. Configure Ollama, LM Studio, or an API provider in Settings.")
        return validate_endpoint(
            c["base_url"],
            allow_lan=bool(c.get("allow_lan", True)),
            allow_cloud=bool(c.get("allow_cloud", False)),
        )

    def _headers(self, *, accept_sse: bool = False, provider_id: str | None = None) -> dict[str, str]:
        h = {"Accept": "text/event-stream" if accept_sse else "application/json"}
        key = self.get_api_key(provider_id) or (self.get_api_key() if provider_id is None else "")
        if key:
            h["Authorization"] = f"Bearer {key}"
        return h

    def _make_async_client(self, timeout: float = 90.0) -> httpx.AsyncClient:
        kwargs: dict[str, Any] = {
            "timeout": httpx.Timeout(timeout, connect=10.0),
            "follow_redirects": False,
            "trust_env": False,
        }
        if self._transport is not None:
            kwargs["transport"] = self._transport
        return httpx.AsyncClient(**kwargs)

    async def test_connection(self) -> dict[str, Any]:
        cfg = self.get_config()
        ep = self._resolved_endpoint(cfg)
        try:
            async with self._make_async_client(timeout=15.0) as client:
                resp = await client.get(f"{ep.base_url}/models", headers=self._headers())
                resp.raise_for_status()
                payload = resp.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise ValueError(
                f"Could not connect to {ep.base_url}/models ({type(exc).__name__}). "
                "Verify the server is running and check your URL/API key."
            ) from None

        raw_models = payload.get("data", []) if isinstance(payload, dict) else []
        models = [str(m["id"]) for m in raw_models if isinstance(m, dict) and m.get("id")]
        return {
            "ok": True,
            "locality": ep.locality,
            "base_url": ep.base_url,
            "models": sorted(set(models)),
            "message": f"Connected ({ep.locality}) — found {len(models)} model(s).",
        }

    async def _try_auto_load_model(
        self,
        ep: ValidatedEndpoint,
        use_model: str,
        provider_id: str | None = None,
    ) -> bool:
        """Attempt to auto-load an unloaded model on a local Unsloth Studio server (POST /v1/load)."""
        if ep.locality not in ("loopback", "lan") or not use_model:
            return False
        logger.info("Local model server reported no model loaded; attempting POST %s/load for %s", ep.base_url, use_model)
        try:
            async with self._make_async_client(timeout=180.0) as load_client:
                resp = await load_client.post(
                    f"{ep.base_url}/load",
                    headers=self._headers(provider_id=provider_id),
                    json={"model_path": use_model, "use_saved_settings": True},
                )
            if 200 <= resp.status_code < 300:
                logger.info("Auto-loaded model %s via %s/load", use_model, ep.base_url)
                return True
            logger.warning(
                "Auto-load via %s/load failed with HTTP %s: %s",
                ep.base_url,
                resp.status_code,
                resp.text[:300],
            )
            return False
        except httpx.HTTPError as exc:
            logger.warning("Auto-load via %s/load errored (%s): %s", ep.base_url, type(exc).__name__, exc)
            return False

    async def _wait_for_local_model_ready(
        self,
        ep: ValidatedEndpoint,
        use_model: str,
        provider_id: str | None = None,
        *,
        initial_delay_s: float = 2.0,
        max_wait_s: float = 25.0,
        poll_interval_s: float = 1.0,
    ) -> bool:
        """Wait briefly for a local model server (e.g. Unsloth Studio) to finish auto-reloading after a 502/503 crash."""
        if ep.locality not in ("loopback", "lan"):
            return False
        logger.info("Local model server returned transient 502/503; waiting for auto-reload of %s", use_model)
        if initial_delay_s > 0:
            await asyncio.sleep(initial_delay_s)
        deadline = time.monotonic() + max_wait_s
        while True:
            try:
                async with self._make_async_client(timeout=5.0) as probe_client:
                    resp = await probe_client.get(
                        f"{ep.base_url}/models",
                        headers=self._headers(provider_id=provider_id),
                    )
                if resp.status_code == 200:
                    payload = resp.json()
                    raw_models = payload.get("data", []) if isinstance(payload, dict) else []
                    reports_load = any(
                        isinstance(m, dict) and ("loaded" in m or isinstance(m.get("status"), dict))
                        for m in raw_models
                    )
                    if not reports_load:
                        return True
                    for m in raw_models:
                        if not isinstance(m, dict):
                            continue
                        is_loaded = m.get("loaded") is True or (
                            isinstance(m.get("status"), dict) and m["status"].get("value") == "loaded"
                        )
                        if is_loaded and (not use_model or str(m.get("id") or "") == use_model):
                            logger.info("Local model %s is loaded and ready after reload", use_model)
                            return True
            except (httpx.HTTPError, ValueError):
                pass
            if time.monotonic() >= deadline:
                return False
            await asyncio.sleep(poll_interval_s)

    async def complete(
        self,
        messages: list[dict[str, Any]],
        *,
        model: str | None = None,
        tools: list[dict[str, Any]] | None = None,
        temperature: float | None = None,
        max_tokens: int = 1800,
        cfg_override: dict[str, Any] | None = None,
        provider_id: str | None = None,
    ) -> dict[str, Any]:
        cfg = cfg_override or self.get_config()
        ep = self._resolved_endpoint(cfg)
        use_model = (model or cfg["model"] or "").strip()
        if not use_model:
            raise ValueError("Select or enter a model name in Settings → AI & MCP.")

        payload: dict[str, Any] = {
            "model": use_model,
            "messages": messages,
            "temperature": cfg["temperature"] if temperature is None else temperature,
            "max_tokens": max_tokens,
            "stream": False,
        }
        if tools:
            payload["tools"] = tools
            payload["tool_choice"] = "auto"

        async with self._make_async_client(timeout=120.0) as client:
            try:
                resp = await client.post(
                    f"{ep.base_url}/chat/completions",
                    headers=self._headers(provider_id=provider_id),
                    json=payload,
                )
            except httpx.HTTPError as exc:
                raise LLMClientError(f"Model request failed ({type(exc).__name__}): {exc}") from None

            if _is_no_model_loaded_error(resp.status_code, resp.text):
                if await self._try_auto_load_model(ep, use_model, provider_id=provider_id):
                    try:
                        resp = await client.post(
                            f"{ep.base_url}/chat/completions",
                            headers=self._headers(provider_id=provider_id),
                            json=payload,
                        )
                    except httpx.HTTPError as exc:
                        raise LLMClientError(f"Model request failed ({type(exc).__name__}): {exc}") from None
            elif _is_transient_local_reload_error(resp.status_code, resp.text):
                if await self._wait_for_local_model_ready(ep, use_model, provider_id=provider_id):
                    try:
                        resp = await client.post(
                            f"{ep.base_url}/chat/completions",
                            headers=self._headers(provider_id=provider_id),
                            json=payload,
                        )
                    except httpx.HTTPError as exc:
                        raise LLMClientError(f"Model request failed ({type(exc).__name__}): {exc}") from None

        if resp.status_code >= 400:
            raise LLMClientError(
                _format_http_error(resp.status_code, resp.text),
                status_code=resp.status_code,
                body=resp.text[:1000],
            )
        try:
            body = resp.json()
            choice = body["choices"][0]
            msg = choice["message"]
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise LLMClientError(f"Malformed model response ({type(exc).__name__})") from None

        return {
            "content": msg.get("content") or "",
            "reasoning_content": msg.get("reasoning_content") or msg.get("reasoning") or "",
            "tool_calls": msg.get("tool_calls") or [],
            "finish_reason": choice.get("finish_reason"),
        }

    async def stream_chat(
        self,
        messages: list[dict[str, Any]],
        *,
        model: str | None = None,
        temperature: float | None = None,
        max_tokens: int = 2048,
        cfg_override: dict[str, Any] | None = None,
        provider_id: str | None = None,
    ) -> AsyncIterator[StreamDelta]:
        cfg = cfg_override or self.get_config()
        ep = self._resolved_endpoint(cfg)
        use_model = (model or cfg["model"] or "").strip()
        if not use_model:
            raise ValueError("Select or enter a model name in Settings → AI & MCP.")

        payload: dict[str, Any] = {
            "model": use_model,
            "messages": messages,
            "temperature": cfg["temperature"] if temperature is None else temperature,
            "max_tokens": max_tokens,
            "stream": True,
        }

        attempted_auto_load = False
        attempted_reload_retry = False
        async with self._make_async_client(timeout=120.0) as client:
            while True:
                try:
                    async with client.stream(
                        "POST",
                        f"{ep.base_url}/chat/completions",
                        headers=self._headers(accept_sse=True, provider_id=provider_id),
                        json=payload,
                    ) as resp:
                        if resp.status_code >= 400:
                            raw = await resp.aread()
                            body_text = raw.decode("utf-8", errors="replace")[:1000]
                            if not attempted_auto_load and _is_no_model_loaded_error(resp.status_code, body_text):
                                attempted_auto_load = True
                                if await self._try_auto_load_model(ep, use_model, provider_id=provider_id):
                                    continue
                            if not attempted_reload_retry and _is_transient_local_reload_error(resp.status_code, body_text):
                                attempted_reload_retry = True
                                if await self._wait_for_local_model_ready(ep, use_model, provider_id=provider_id):
                                    continue
                            raise LLMClientError(
                                _format_http_error(resp.status_code, body_text),
                                status_code=resp.status_code,
                                body=body_text,
                            )
                        async for line in resp.aiter_lines():
                            if not line or not line.startswith("data:"):
                                continue
                            data_str = line[5:].strip()
                            if data_str == "[DONE]":
                                return
                            try:
                                obj = json.loads(data_str)
                            except json.JSONDecodeError:
                                continue
                            choices = obj.get("choices") or []
                            if not choices:
                                continue
                            ch = choices[0]
                            delta_obj = ch.get("delta") or {}
                            content = delta_obj.get("content") or ""
                            reasoning = delta_obj.get("reasoning_content") or delta_obj.get("reasoning") or ""
                            tool_calls = delta_obj.get("tool_calls") or []
                            finish_reason = ch.get("finish_reason")
                            if content or reasoning or tool_calls or finish_reason:
                                yield StreamDelta(
                                    content=content,
                                    reasoning=reasoning,
                                    tool_calls=tool_calls,
                                    finish_reason=finish_reason,
                                )
                        return
                except httpx.HTTPError as exc:
                    raise LLMClientError(f"Streaming request failed ({type(exc).__name__}): {exc}") from None
