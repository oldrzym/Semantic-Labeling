from __future__ import annotations

from pydantic import BaseModel, Field


class CategoryInput(BaseModel):
    code: str = Field(min_length=1, max_length=32)
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)


class CreateJobRequest(BaseModel):
    corpus_id: int
    title: str | None = None
    model: str | None = None
    system_prompt: str | None = Field(default=None, max_length=20000)
    categories: list[CategoryInput] = Field(min_length=1)
    max_lines_per_chunk: int = Field(default=60, ge=10, le=200)
    max_output_tokens: int = Field(default=4096, ge=256, le=16000)


class CorpusSummary(BaseModel):
    id: int
    title: str
    source_filename: str
    include_pages: str | None
    page_count: int
    line_count: int
    created_at: str


class JobSummary(BaseModel):
    id: str
    corpus_id: int
    title: str
    model: str
    status: str
    openai_batch_id: str | None
    created_at: str
    updated_at: str
    parse_errors: str | None = None
