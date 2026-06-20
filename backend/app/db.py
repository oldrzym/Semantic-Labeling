from __future__ import annotations

import sqlite3
from datetime import datetime, timezone

from .settings import settings


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def connect() -> sqlite3.Connection:
    settings.ensure_dirs()
    db = sqlite3.connect(settings.db_path)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def init_db() -> None:
    settings.ensure_dirs()
    with connect() as db:
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS corpora (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                source_filename TEXT NOT NULL,
                include_pages TEXT,
                page_count INTEGER NOT NULL,
                line_count INTEGER NOT NULL,
                text_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS corpus_lines (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                corpus_id INTEGER NOT NULL REFERENCES corpora(id) ON DELETE CASCADE,
                line_no INTEGER NOT NULL,
                page_no INTEGER,
                text TEXT NOT NULL,
                word_count INTEGER NOT NULL,
                UNIQUE(corpus_id, line_no)
            );

            CREATE TABLE IF NOT EXISTS jobs (
                id TEXT PRIMARY KEY,
                corpus_id INTEGER NOT NULL REFERENCES corpora(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                model TEXT NOT NULL,
                status TEXT NOT NULL,
                categories_json TEXT NOT NULL,
                system_prompt TEXT,
                max_lines_per_chunk INTEGER NOT NULL,
                input_file_id TEXT,
                output_file_id TEXT,
                error_file_id TEXT,
                openai_batch_id TEXT,
                request_counts_json TEXT,
                batch_raw_json TEXT,
                request_jsonl_path TEXT,
                parse_errors TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS job_chunks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
                chunk_index INTEGER NOT NULL,
                custom_id TEXT NOT NULL,
                line_start INTEGER NOT NULL,
                line_end INTEGER NOT NULL,
                UNIQUE(job_id, chunk_index),
                UNIQUE(custom_id)
            );

            CREATE TABLE IF NOT EXISTS annotations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
                corpus_id INTEGER NOT NULL REFERENCES corpora(id) ON DELETE CASCADE,
                line_no INTEGER NOT NULL,
                start_word INTEGER NOT NULL,
                end_word INTEGER NOT NULL,
                category_code TEXT NOT NULL,
                marker TEXT,
                raw_line TEXT NOT NULL
            );
            """
        )
        ensure_column(db, "jobs", "request_counts_json", "TEXT")
        ensure_column(db, "jobs", "batch_raw_json", "TEXT")
        ensure_column(db, "jobs", "system_prompt", "TEXT")


def ensure_column(db: sqlite3.Connection, table: str, column: str, definition: str) -> None:
    columns = {row["name"] for row in db.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in columns:
        db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
