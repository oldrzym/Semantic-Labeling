from __future__ import annotations

import json
import re
import uuid
from pathlib import Path
from typing import Any

import httpx
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from .db import connect, init_db, utc_now
from .openai_batch import (
    OpenAIClient,
    OpenAIConfigError,
    extract_response_text,
    write_batch_jsonl,
)
from .prompting import SYSTEM_PROMPT, build_user_prompt
from .schemas import CategoryInput, CreateJobRequest
from .settings import settings
from .text_processing import chunk_lines, extract_text_from_upload, get_words


CATEGORY_CODE_RE = re.compile(r"^[A-Z][A-Z0-9_]{0,31}$")
TERMINAL_STATUSES = {"completed", "failed", "expired", "cancelled"}
SERVICE_LABELS = {"CODE", "LABEL", "CATEGORY_CODE", "ALLOWED_LABELS", "NAME", "DESCRIPTION"}

app = FastAPI(title="Semantic Corpus Annotator", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup() -> None:
    init_db()


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"ok": True}


@app.get("/api/config")
def config() -> dict[str, Any]:
    return {
        "openai_configured": bool(settings.openai_api_key),
        "default_model": settings.default_openai_model,
        "default_system_prompt": SYSTEM_PROMPT,
        "prompt_caching": "automatic_on_openai_recent_models",
    }


@app.post("/api/corpora/upload")
async def upload_corpus(
    file: UploadFile = File(...),
    title: str | None = Form(None),
    include_pages: str | None = Form(None),
) -> dict[str, Any]:
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")

    try:
        page_count, lines, text_hash = extract_text_from_upload(file.filename, content, include_pages)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not extract text: {exc}") from exc

    if not lines:
        raise HTTPException(status_code=400, detail="No corpus lines found after extraction/filtering")

    created_at = utc_now()
    corpus_title = title.strip() if title and title.strip() else Path(file.filename).stem
    safe_name = safe_filename(file.filename)

    with connect() as db:
        cursor = db.execute(
            """
            INSERT INTO corpora
                (title, source_filename, include_pages, page_count, line_count, text_hash, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (corpus_title, file.filename, include_pages, page_count, len(lines), text_hash, created_at),
        )
        corpus_id = int(cursor.lastrowid)
        db.executemany(
            """
            INSERT INTO corpus_lines (corpus_id, line_no, page_no, text, word_count)
            VALUES (?, ?, ?, ?, ?)
            """,
            [(corpus_id, line.line_no, line.page_no, line.text, line.word_count) for line in lines],
        )

    upload_path = settings.upload_dir / f"{corpus_id}_{safe_name}"
    upload_path.write_bytes(content)

    return get_corpus(corpus_id)


@app.get("/api/corpora")
def list_corpora() -> list[dict[str, Any]]:
    with connect() as db:
        rows = db.execute(
            """
            SELECT id, title, source_filename, include_pages, page_count, line_count, created_at
            FROM corpora
            ORDER BY id DESC
            """
        ).fetchall()
    return [dict(row) for row in rows]


@app.get("/api/corpora/{corpus_id}")
def get_corpus(corpus_id: int) -> dict[str, Any]:
    with connect() as db:
        corpus = db.execute("SELECT * FROM corpora WHERE id = ?", (corpus_id,)).fetchone()
        if not corpus:
            raise HTTPException(status_code=404, detail="Corpus not found")
        lines = db.execute(
            """
            SELECT line_no, page_no, text, word_count
            FROM corpus_lines
            WHERE corpus_id = ?
            ORDER BY line_no
            """,
            (corpus_id,),
        ).fetchall()
    return {**dict(corpus), "lines": [dict(line) for line in lines]}


@app.delete("/api/corpora/{corpus_id}")
def delete_corpus(corpus_id: int) -> dict[str, Any]:
    with connect() as db:
        corpus = db.execute("SELECT id FROM corpora WHERE id = ?", (corpus_id,)).fetchone()
        if not corpus:
            raise HTTPException(status_code=404, detail="Corpus not found")
        db.execute("DELETE FROM corpora WHERE id = ?", (corpus_id,))
    return {"ok": True, "deleted_corpus_id": corpus_id}


@app.post("/api/jobs")
async def create_job(payload: CreateJobRequest) -> dict[str, Any]:
    if not settings.openai_api_key:
        raise HTTPException(status_code=400, detail="OPENAI_API_KEY is not configured in backend environment")

    categories = normalize_categories(payload.categories)
    model = payload.model.strip() if payload.model and payload.model.strip() else settings.default_openai_model
    system_prompt = payload.system_prompt.strip() if payload.system_prompt and payload.system_prompt.strip() else SYSTEM_PROMPT
    job_id = uuid.uuid4().hex
    now = utc_now()

    with connect() as db:
        corpus = db.execute("SELECT * FROM corpora WHERE id = ?", (payload.corpus_id,)).fetchone()
        if not corpus:
            raise HTTPException(status_code=404, detail="Corpus not found")
        lines = fetch_lines(db, payload.corpus_id)
        if not lines:
            raise HTTPException(status_code=400, detail="Corpus has no lines")

        title = payload.title.strip() if payload.title and payload.title.strip() else f"{corpus['title']} / {now}"
        chunks = chunk_lines(lines, payload.max_lines_per_chunk)
        requests = []
        chunk_rows = []

        for index, chunk in enumerate(chunks, start=1):
            custom_id = f"{job_id}:chunk:{index:04d}"
            request_body = {
                "model": model,
                "instructions": system_prompt,
                "input": build_user_prompt(categories, chunk),
                "max_output_tokens": payload.max_output_tokens,
                "store": False,
            }
            requests.append(
                {
                    "custom_id": custom_id,
                    "method": "POST",
                    "url": "/v1/responses",
                    "body": request_body,
                }
            )
            chunk_rows.append((job_id, index, custom_id, chunk[0]["line_no"], chunk[-1]["line_no"]))

        jsonl_path = settings.batch_dir / f"{job_id}.jsonl"
        write_batch_jsonl(jsonl_path, requests)

        db.execute(
            """
            INSERT INTO jobs
                (id, corpus_id, title, model, status, categories_json, system_prompt, max_lines_per_chunk,
                 request_jsonl_path, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                job_id,
                payload.corpus_id,
                title,
                model,
                "creating",
                json.dumps([category.model_dump() for category in categories], ensure_ascii=False),
                system_prompt,
                payload.max_lines_per_chunk,
                str(jsonl_path),
                now,
                now,
            ),
        )
        db.executemany(
            """
            INSERT INTO job_chunks (job_id, chunk_index, custom_id, line_start, line_end)
            VALUES (?, ?, ?, ?, ?)
            """,
            chunk_rows,
        )

    try:
        client = OpenAIClient()
        uploaded = await client.upload_batch_file(jsonl_path)
        batch = await client.create_batch(uploaded["id"], job_id)
    except OpenAIConfigError as exc:
        mark_job_failed(job_id, str(exc))
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except httpx.HTTPStatusError as exc:
        detail = safe_http_error_detail(exc)
        mark_job_failed(job_id, detail)
        raise HTTPException(status_code=502, detail=detail) from exc
    except Exception as exc:
        mark_job_failed(job_id, str(exc))
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    with connect() as db:
        db.execute(
            """
            UPDATE jobs
            SET status = ?, input_file_id = ?, openai_batch_id = ?,
                request_counts_json = ?, batch_raw_json = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                batch.get("status", "submitted"),
                uploaded.get("id"),
                batch.get("id"),
                json.dumps(batch.get("request_counts") or {}, ensure_ascii=False),
                json.dumps(batch, ensure_ascii=False),
                utc_now(),
                job_id,
            ),
        )

    return get_job(job_id)


@app.get("/api/jobs")
def list_jobs(corpus_id: int | None = None) -> list[dict[str, Any]]:
    sql = """
        SELECT id, corpus_id, title, model, status, openai_batch_id,
               request_counts_json, created_at, updated_at, parse_errors
        FROM jobs
    """
    params: tuple[Any, ...] = ()
    if corpus_id is not None:
        sql += " WHERE corpus_id = ?"
        params = (corpus_id,)
    sql += " ORDER BY created_at DESC"
    with connect() as db:
        rows = db.execute(sql, params).fetchall()
    result = []
    for row in rows:
        item = dict(row)
        item["request_counts"] = json.loads(item.pop("request_counts_json") or "{}")
        result.append(item)
    return result


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str) -> dict[str, Any]:
    with connect() as db:
        job = db.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        chunks = db.execute(
            """
            SELECT chunk_index, custom_id, line_start, line_end
            FROM job_chunks
            WHERE job_id = ?
            ORDER BY chunk_index
            """,
            (job_id,),
        ).fetchall()
        annotation_count = db.execute(
            "SELECT COUNT(*) AS count FROM annotations WHERE job_id = ?",
            (job_id,),
        ).fetchone()["count"]
    result = dict(job)
    result["categories"] = json.loads(result.pop("categories_json"))
    result["request_counts"] = json.loads(result.get("request_counts_json") or "{}")
    result["chunks"] = [dict(chunk) for chunk in chunks]
    result["annotation_count"] = annotation_count
    return result


@app.post("/api/jobs/{job_id}/refresh")
async def refresh_job(job_id: str) -> dict[str, Any]:
    with connect() as db:
        job = db.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        batch_id = job["openai_batch_id"]
        if not batch_id:
            return get_job(job_id)

    try:
        batch = await OpenAIClient().retrieve_batch(batch_id)
    except httpx.HTTPStatusError as exc:
        raise HTTPException(status_code=502, detail=safe_http_error_detail(exc)) from exc

    status = batch.get("status", "unknown")
    output_file_id = batch.get("output_file_id")
    error_file_id = batch.get("error_file_id")

    with connect() as db:
        db.execute(
            """
            UPDATE jobs
            SET status = ?, output_file_id = ?, error_file_id = ?,
                request_counts_json = ?, batch_raw_json = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                status,
                output_file_id,
                error_file_id,
                json.dumps(batch.get("request_counts") or {}, ensure_ascii=False),
                json.dumps(batch, ensure_ascii=False),
                utc_now(),
                job_id,
            ),
        )

    if status == "completed" and output_file_id:
        await parse_completed_job(job_id, output_file_id)

    return get_job(job_id)


@app.get("/api/jobs/{job_id}/result")
def get_job_result(job_id: str) -> dict[str, Any]:
    with connect() as db:
        job = db.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        corpus = db.execute("SELECT * FROM corpora WHERE id = ?", (job["corpus_id"],)).fetchone()
        lines = fetch_lines(db, job["corpus_id"])
        annotations = db.execute(
            """
            SELECT id, line_no, start_word, end_word, category_code, marker
            FROM annotations
            WHERE job_id = ?
            ORDER BY line_no, start_word, end_word
            """,
            (job_id,),
        ).fetchall()

    category_counts: dict[str, int] = {}
    for annotation in annotations:
        category_counts[annotation["category_code"]] = category_counts.get(annotation["category_code"], 0) + 1

    return {
        "job": get_job(job_id),
        "corpus": dict(corpus),
        "lines": [{**line, "words": get_words(line["text"])} for line in lines],
        "annotations": [dict(annotation) for annotation in annotations],
        "category_counts": category_counts,
    }


async def parse_completed_job(job_id: str, output_file_id: str) -> None:
    content = await OpenAIClient().download_file_content(output_file_id)
    with connect() as db:
        job = db.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if not job:
            return
        categories = [CategoryInput(**item) for item in json.loads(job["categories_json"])]
        category_codes = {category.code for category in categories}
        line_word_counts = {
            row["line_no"]: row["word_count"]
            for row in db.execute(
                "SELECT line_no, word_count FROM corpus_lines WHERE corpus_id = ?",
                (job["corpus_id"],),
            ).fetchall()
        }

        parsed_rows = []
        errors: list[str] = []
        for output_index, raw_json in enumerate(content.splitlines(), start=1):
            if not raw_json.strip():
                continue
            try:
                item = json.loads(raw_json)
            except json.JSONDecodeError as exc:
                errors.append(f"Output line {output_index}: invalid JSON: {exc}")
                continue

            response = item.get("response") or {}
            status_code = response.get("status_code")
            if status_code != 200:
                errors.append(f"{item.get('custom_id')}: status {status_code}: {response.get('body')}")
                continue
            body = response.get("body") or {}
            text = extract_response_text(body)
            rows, row_errors = parse_tsv_annotations(text, category_codes, line_word_counts)
            parsed_rows.extend(rows)
            errors.extend([f"{item.get('custom_id')}: {error}" for error in row_errors])

        db.execute("DELETE FROM annotations WHERE job_id = ?", (job_id,))
        db.executemany(
            """
            INSERT INTO annotations
                (job_id, corpus_id, line_no, start_word, end_word, category_code, marker, raw_line)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    job_id,
                    job["corpus_id"],
                    row["line_no"],
                    row["start_word"],
                    row["end_word"],
                    row["category_code"],
                    row["marker"],
                    row["raw_line"],
                )
                for row in parsed_rows
            ],
        )
        db.execute(
            "UPDATE jobs SET parse_errors = ?, updated_at = ? WHERE id = ?",
            ("\n".join(errors[:200]) if errors else None, utc_now(), job_id),
        )


def parse_tsv_annotations(
    text: str,
    category_codes: set[str],
    line_word_counts: dict[int, int],
) -> tuple[list[dict[str, Any]], list[str]]:
    rows: list[dict[str, Any]] = []
    errors: list[str] = []

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("```") or line.lower().startswith("line_id"):
            continue
        parts = line.split("\t")
        if len(parts) < 4:
            parts = re.split(r"\s+", line)
        if len(parts) < 4:
            errors.append(f"Bad TSV row: {raw_line}")
            continue

        try:
            line_no = int(parts[0].strip("[]"))
            start_word = int(parts[1])
            end_word = int(parts[2])
        except ValueError:
            errors.append(f"Bad coordinates: {raw_line}")
            continue

        category_code = parts[3].strip().upper()
        if category_code == "NONE":
            continue
        if category_code in SERVICE_LABELS and category_code not in category_codes:
            continue
        if category_code not in category_codes:
            errors.append(f"Unknown category {category_code}: {raw_line}")
            continue
        if line_no not in line_word_counts:
            errors.append(f"Unknown line {line_no}: {raw_line}")
            continue
        count = line_word_counts[line_no]
        if start_word < 1 or end_word < start_word or start_word > count:
            errors.append(f"Word range out of bounds: {raw_line}")
            continue
        if end_word > count:
            # Salvage a multi-word span whose end overran the line: clamp to the
            # last real word instead of dropping the whole annotation.
            end_word = count

        rows.append(
            {
                "line_no": line_no,
                "start_word": start_word,
                "end_word": end_word,
                "category_code": category_code,
                "marker": None,
                "raw_line": raw_line,
            }
        )

    return rows, errors


def normalize_categories(categories: list[CategoryInput]) -> list[CategoryInput]:
    normalized = []
    seen: set[str] = set()
    for category in categories:
        code = category.code.strip().upper()
        if not CATEGORY_CODE_RE.fullmatch(code):
            raise HTTPException(
                status_code=400,
                detail=f"Bad category code '{category.code}'. Use A-Z, 0-9 and underscores; start with a letter.",
            )
        if code in seen:
            raise HTTPException(status_code=400, detail=f"Duplicate category code: {code}")
        seen.add(code)
        normalized.append(
            CategoryInput(
                code=code,
                name=category.name.strip(),
                description=category.description.strip(),
            )
        )
    return normalized


def fetch_lines(db: Any, corpus_id: int) -> list[dict[str, Any]]:
    rows = db.execute(
        """
        SELECT line_no, page_no, text, word_count
        FROM corpus_lines
        WHERE corpus_id = ?
        ORDER BY line_no
        """,
        (corpus_id,),
    ).fetchall()
    return [dict(row) for row in rows]


def mark_job_failed(job_id: str, error: str) -> None:
    with connect() as db:
        db.execute(
            "UPDATE jobs SET status = ?, parse_errors = ?, updated_at = ? WHERE id = ?",
            ("failed", error, utc_now(), job_id),
        )


def safe_http_error_detail(exc: httpx.HTTPStatusError) -> str:
    try:
        body = exc.response.json()
    except ValueError:
        body = exc.response.text
    return f"OpenAI API error {exc.response.status_code}: {body}"


def safe_filename(value: str) -> str:
    clean = re.sub(r"[^A-Za-zА-Яа-яЁё0-9._-]+", "_", value).strip("._")
    return clean or "upload.bin"
