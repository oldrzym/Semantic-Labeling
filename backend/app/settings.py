from __future__ import annotations

import os
from pathlib import Path


class Settings:
    def __init__(self) -> None:
        self.openai_api_key = os.getenv("OPENAI_API_KEY", "").strip()
        self.openai_base_url = os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
        self.default_openai_model = os.getenv("DEFAULT_OPENAI_MODEL", "gpt-5.4-mini").strip()
        self.data_dir = Path(os.getenv("APP_DATA_DIR", "/app/data"))
        self.upload_dir = self.data_dir / "uploads"
        self.batch_dir = self.data_dir / "batches"
        self.db_path = self.data_dir / "app.db"

    def ensure_dirs(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.batch_dir.mkdir(parents=True, exist_ok=True)


settings = Settings()
