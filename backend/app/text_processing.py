from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass
from io import BytesIO

from pypdf import PdfReader


WORD_RE = re.compile(r"[A-Za-zА-Яа-яЁё0-9]+(?:[-'][A-Za-zА-Яа-яЁё0-9]+)*")


@dataclass(frozen=True)
class TextLine:
    line_no: int
    page_no: int | None
    text: str
    word_count: int


def normalize_line(raw_line: str) -> str:
    return re.sub(r"\s+", " ", raw_line).strip()


def get_words(text: str) -> list[dict]:
    words = []
    for index, match in enumerate(WORD_RE.finditer(text), start=1):
        words.append(
            {
                "index": index,
                "text": match.group(0),
                "start": match.start(),
                "end": match.end(),
            }
        )
    return words


def word_count(text: str) -> int:
    return len(get_words(text))


def parse_page_ranges(value: str | None, page_count: int) -> set[int] | None:
    if not value or not value.strip():
        return None
    selected: set[int] = set()
    for part in value.split(","):
        token = part.strip()
        if not token:
            continue
        if "-" in token:
            left, right = token.split("-", 1)
            start = int(left.strip())
            end = int(right.strip())
            if start > end:
                raise ValueError(f"Invalid page range: {token}")
            selected.update(range(start, end + 1))
        else:
            selected.add(int(token))
    invalid = [page for page in selected if page < 1 or page > page_count]
    if invalid:
        raise ValueError(f"Page numbers out of range: {invalid[:5]}")
    return selected


def extract_text_from_upload(filename: str, content: bytes, include_pages: str | None) -> tuple[int, list[TextLine], str]:
    suffix = filename.lower().rsplit(".", 1)[-1] if "." in filename else ""
    if suffix == "pdf":
        pages = extract_pdf_pages(content)
    else:
        pages = [(None, decode_text(content))]

    page_count = len(pages) if suffix == "pdf" else 1
    selected_pages = parse_page_ranges(include_pages, page_count) if suffix == "pdf" else None

    lines: list[TextLine] = []
    line_no = 1
    for page_no, page_text in pages:
        if page_no is not None and selected_pages is not None and page_no not in selected_pages:
            continue
        for raw_line in page_text.splitlines():
            line = normalize_line(raw_line)
            if should_skip_line(line):
                continue
            lines.append(TextLine(line_no=line_no, page_no=page_no, text=line, word_count=word_count(line)))
            line_no += 1

    text_hash = hashlib.sha256("\n".join(line.text for line in lines).encode("utf-8")).hexdigest()
    return page_count, lines, text_hash


def extract_pdf_pages(content: bytes) -> list[tuple[int, str]]:
    reader = PdfReader(BytesIO(content))
    pages = []
    for index, page in enumerate(reader.pages, start=1):
        pages.append((index, page.extract_text() or ""))
    return pages


def decode_text(content: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "cp1251"):
        try:
            return content.decode(encoding)
        except UnicodeDecodeError:
            continue
    return content.decode("utf-8", errors="replace")


LETTER_RE = re.compile(r"[A-Za-zА-Яа-яЁё]")


def should_skip_line(line: str) -> bool:
    if not line:
        return True
    if re.fullmatch(r"\d{1,4}", line):
        return True
    # Lines without any letters carry no taggable lexis: page numbers with dashes
    # ("— 12 —"), separators ("* * *"), stray punctuation. Drop them as noise.
    if not LETTER_RE.search(line):
        return True
    return False


def chunk_lines(lines: list[dict], max_lines_per_chunk: int) -> list[list[dict]]:
    return [lines[index : index + max_lines_per_chunk] for index in range(0, len(lines), max_lines_per_chunk)]
