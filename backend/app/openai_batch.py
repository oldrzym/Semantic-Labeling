from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import httpx

from .settings import settings


class OpenAIConfigError(RuntimeError):
    pass


class OpenAIClient:
    def __init__(self) -> None:
        if not settings.openai_api_key:
            raise OpenAIConfigError("OPENAI_API_KEY is not configured")
        self.base_url = settings.openai_base_url
        self.headers = {"Authorization": f"Bearer {settings.openai_api_key}"}

    async def upload_batch_file(self, path: Path) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=120) as client:
            with path.open("rb") as handle:
                response = await client.post(
                    f"{self.base_url}/files",
                    headers=self.headers,
                    data={"purpose": "batch"},
                    files={"file": (path.name, handle, "application/jsonl")},
                )
        response.raise_for_status()
        return response.json()

    async def create_batch(self, input_file_id: str, job_id: str) -> dict[str, Any]:
        payload = {
            "input_file_id": input_file_id,
            "endpoint": "/v1/responses",
            "completion_window": "24h",
            "metadata": {"job_id": job_id},
        }
        async with httpx.AsyncClient(timeout=60) as client:
            response = await client.post(
                f"{self.base_url}/batches",
                headers={**self.headers, "Content-Type": "application/json"},
                json=payload,
            )
        response.raise_for_status()
        return response.json()

    async def retrieve_batch(self, batch_id: str) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=60) as client:
            response = await client.get(f"{self.base_url}/batches/{batch_id}", headers=self.headers)
        response.raise_for_status()
        return response.json()

    async def download_file_content(self, file_id: str) -> str:
        async with httpx.AsyncClient(timeout=120) as client:
            response = await client.get(f"{self.base_url}/files/{file_id}/content", headers=self.headers)
        response.raise_for_status()
        return response.text


def write_batch_jsonl(
    path: Path,
    custom_requests: list[dict[str, Any]],
) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as handle:
        for request in custom_requests:
            handle.write(json.dumps(request, ensure_ascii=False, separators=(",", ":")))
            handle.write("\n")


def extract_response_text(body: dict[str, Any]) -> str:
    if isinstance(body.get("output_text"), str):
        return body["output_text"]

    parts: list[str] = []
    for output_item in body.get("output", []) or []:
        for content_item in output_item.get("content", []) or []:
            if isinstance(content_item.get("text"), str):
                parts.append(content_item["text"])
    return "\n".join(parts)
