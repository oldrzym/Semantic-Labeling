import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileText,
  Filter,
  Play,
  Plus,
  RefreshCw,
  Settings,
  TableProperties,
  Trash2,
  Upload,
} from "lucide-react";

const DEFAULT_CATEGORY_ROWS = [
  {
    id: "cat_toponyms",
    name: "Топонимы",
    description: "Географические названия, города, реки, улицы, районы, локусы.",
  },
  {
    id: "cat_anthroponyms",
    name: "Антропонимы",
    description: "Имена людей, фамилии, персонажи, исторические лица.",
  },
  {
    id: "cat_other_names",
    name: "Другие имена собственные",
    description: "Названия организаций, произведений, праздников и иных именованных объектов.",
  },
  {
    id: "cat_landscape",
    name: "Ландшафт",
    description: "Рельеф и пространственные формы; дороги и пути, если они описывают пространство текста.",
  },
  {
    id: "cat_cyclic_time",
    name: "Время циклическое",
    description: "Времена суток, сезоны, месяцы, повторяющиеся календарные и природные циклы.",
  },
  {
    id: "cat_historical_time",
    name: "Время историческое",
    description: "Даты, эпохи, войны, исторические периоды и события.",
  },
  {
    id: "cat_flora",
    name: "Флора",
    description: "Растения, растительный мир, части растений и растительные образы.",
  },
  {
    id: "cat_fauna",
    name: "Фауна",
    description: "Животные, птицы, насекомые, рыбы и животные образы.",
  },
  {
    id: "cat_nature",
    name: "Неживая природа",
    description: "Неживые природные объекты, природные стихии, погода и атмосферные явления.",
  },
  {
    id: "cat_material",
    name: "Предметный мир",
    description: "Хозяйственные вещи, орудия труда, оружие, транспорт, одежда, атрибуты творчества.",
  },
  {
    id: "cat_art",
    name: "Искусство и культура",
    description: "Искусство, культура, творчество, литература, музыка, религия как культурный код.",
  },
  {
    id: "cat_color",
    name: "Цвет",
    description: "Цветовые признаки, цветонаименования и слова изменения цвета.",
  },
  {
    id: "cat_emotions",
    name: "Эмоции",
    description: "Эмоции, чувства, психологические и телесно переживаемые состояния.",
  },
  {
    id: "cat_food",
    name: "Еда и напитки",
    description: "Еда, напитки, застолье, посуда и связанные с приемом пищи предметы.",
  },
  {
    id: "cat_architecture",
    name: "Архитектура",
    description: "Соборы, церкви, башни, стены, мосты, дома, вокзалы, крепости и другие сооружения.",
  },
];

const TERMINAL = new Set(["completed", "failed", "expired", "cancelled"]);
const PALETTE = [
  "#dfe7f3",
  "#e3edd9",
  "#f5e6c8",
  "#f3dcd9",
  "#e4e0f1",
  "#d6ece8",
  "#f1ddea",
  "#e8e2d6",
  "#d9ecf0",
  "#f0e7cf",
  "#e2ecc9",
  "#ece0ef",
  "#f3e2cf",
  "#dde7ee",
  "#f0dcdf",
];

const MODEL_OPTIONS = ["gpt-5.4-mini", "gpt-5.4-nano", "gpt-5-nano", "gpt-4.1-mini", "gpt-4.1"];

async function api(path, options = {}) {
  const response = await fetch(path, options);
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    const rawBody = await response.text();
    try {
      const body = JSON.parse(rawBody);
      message = body.detail || message;
    } catch {
      message = rawBody || message;
    }
    throw new Error(message);
  }
  return response.json();
}

function makeRowId() {
  return `cat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function categoriesToPayload(rows) {
  // Short, opaque, stable codes (C1, C2, ...). The model only has to echo a tiny
  // token, so it can't mangle a long transliteration; the meaning lives in the
  // name/description we pass alongside. Cheaper in tokens too.
  return rows
    .map((row) => ({
      name: row.name.trim(),
      description: row.description.trim(),
    }))
    .filter((row) => row.name)
    .map((row, index) => ({
      code: `C${index + 1}`,
      name: row.name,
      description: row.description || row.name,
    }));
}

function getFileStem(fileName) {
  return fileName.replace(/\.[^.]+$/, "");
}

function spanText(line, annotation) {
  if (!line?.words?.length) return "";
  const first = line.words[annotation.start_word - 1];
  const last = line.words[annotation.end_word - 1];
  if (!first || !last) return "";
  return line.text.slice(first.start, last.end);
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[";\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function exportAnnotationsCsv(result, categoryMap) {
  const lineMap = new Map(result.lines.map((line) => [line.line_no, line]));
  const header = ["строка", "страница", "слова", "категория", "код", "фрагмент"];
  const rows = result.annotations.map((annotation) => {
    const line = lineMap.get(annotation.line_no);
    const category = categoryMap.get(annotation.category_code);
    return [
      annotation.line_no,
      line?.page_no ?? "",
      `${annotation.start_word}-${annotation.end_word}`,
      category?.name || annotation.category_code,
      annotation.category_code,
      line ? spanText(line, annotation) : "",
    ];
  });
  const body = [header, ...rows].map((row) => row.map(csvCell).join(";")).join("\r\n");
  const blob = new Blob(["﻿" + body], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${(result.corpus?.title || "annotations").replace(/[^\wА-Яа-яЁё.-]+/g, "_")}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

const ERROR_PREFIX_RE = /^[0-9a-f]+:chunk:\d+:\s*/i;

function parseTsvCoords(tsv) {
  const parts = tsv.trim().split(/\s+/);
  return { lineNo: Number(parts[0]), startWord: Number(parts[1]), endWord: Number(parts[2]), tail: parts[3] };
}

// Turn the backend's raw error log into structured items we can render in Russian.
function parseJobErrors(raw) {
  const items = [];
  for (const rawLine of String(raw || "").split("\n")) {
    const body = rawLine.trim().replace(ERROR_PREFIX_RE, "");
    if (!body) continue;
    let m;
    if ((m = body.match(/^Unknown category (\S+):\s*(.+)$/))) {
      const c = parseTsvCoords(m[2]);
      items.push({ reason: "unknown_category", label: m[1], lineNo: c.lineNo, startWord: c.startWord, endWord: c.endWord });
    } else if ((m = body.match(/^Word range out of bounds:\s*(.+)$/))) {
      const c = parseTsvCoords(m[1]);
      items.push({ reason: "out_of_bounds", label: c.tail, lineNo: c.lineNo, startWord: c.startWord, endWord: c.endWord });
    } else if ((m = body.match(/^Unknown line (\d+):\s*(.+)$/))) {
      const c = parseTsvCoords(m[2]);
      items.push({ reason: "unknown_line", label: c.tail, lineNo: c.lineNo, startWord: c.startWord, endWord: c.endWord });
    } else {
      items.push({ reason: "other", raw: body });
    }
  }
  return items;
}

function resolveFragment(line, startWord, endWord) {
  if (!line?.words?.length || !startWord) return "";
  const first = line.words[startWord - 1];
  if (!first) return "";
  const last = line.words[Math.min(endWord, line.words.length) - 1] || first;
  return line.text.slice(first.start, last.end);
}

function describeError(item, line) {
  switch (item.reason) {
    case "unknown_category":
      return `код «${item.label}» не входит в список категорий`;
    case "out_of_bounds":
      return line?.words?.length
        ? `слово №${item.endWord} вне строки (в ней ${line.words.length} сл.)`
        : "номер слова вне строки";
    case "unknown_line":
      return "такой строки нет в тексте";
    default:
      return "не удалось разобрать строку ответа";
  }
}

function truncate(text, max = 70) {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function ParseErrors({ text, result }) {
  const lineMap = useMemo(() => new Map((result?.lines || []).map((line) => [line.line_no, line])), [result]);
  const items = useMemo(() => parseJobErrors(text), [text]);
  if (!items.length) return null;
  return (
    <details className="parse-errors">
      <summary>{items.length} меток модель вернула, но они не прошли проверку (показать)</summary>
      <p className="pe-intro">
        Эти фрагменты не попали в разметку: модель указала несуществующий код категории или номер слова вне строки.
      </p>
      <div className="parse-error-list">
        {items.map((item, index) => {
          const line = item.lineNo ? lineMap.get(item.lineNo) : null;
          const fragment = resolveFragment(line, item.startWord, item.endWord);
          const shown = fragment || (line ? line.text : item.raw || "");
          return (
            <div className="parse-error-item" key={index}>
              {item.lineNo ? <span className="pe-loc">стр. {item.lineNo}</span> : null}
              {shown ? <span className="pe-frag">«{truncate(shown)}»</span> : null}
              <span className="pe-reason">{describeError(item, line)}</span>
            </div>
          );
        })}
      </div>
    </details>
  );
}

export function App() {
  const [config, setConfig] = useState(null);
  const [corpora, setCorpora] = useState([]);
  const [selectedCorpusId, setSelectedCorpusId] = useState(null);
  const [selectedCorpus, setSelectedCorpus] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [selectedJobId, setSelectedJobId] = useState(null);
  const [selectedJob, setSelectedJob] = useState(null);
  const [result, setResult] = useState(null);
  const [categoryRows, setCategoryRows] = useState(DEFAULT_CATEGORY_ROWS);
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState("");
  const [includePages, setIncludePages] = useState("");
  const [model, setModel] = useState("");
  const [basePrompt, setBasePrompt] = useState("");
  const [maxLines, setMaxLines] = useState(() => Number(localStorage.getItem("semantic-annotator-max-lines") || 60));
  const [filter, setFilter] = useState("ALL");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [projectTab, setProjectTab] = useState("texts");
  const [mainTab, setMainTab] = useState("text");
  const [showImport, setShowImport] = useState(false);

  const categories = useMemo(() => categoriesToPayload(categoryRows), [categoryRows]);
  const categoriesForDisplay = result?.job?.categories || selectedJob?.categories || categories;
  const categoryMap = useMemo(() => {
    const map = new Map();
    categoriesForDisplay.forEach((category, index) => {
      map.set(category.code, { ...category, color: PALETTE[index % PALETTE.length] });
    });
    return map;
  }, [categoriesForDisplay]);

  useEffect(() => {
    loadInitial();
  }, []);

  useEffect(() => {
    if (model) localStorage.setItem("semantic-annotator-model", model);
  }, [model]);

  useEffect(() => {
    if (basePrompt) localStorage.setItem("semantic-annotator-base-prompt", basePrompt);
  }, [basePrompt]);

  useEffect(() => {
    localStorage.setItem("semantic-annotator-max-lines", String(maxLines));
  }, [maxLines]);

  useEffect(() => {
    if (!selectedCorpusId) {
      setSelectedCorpus(null);
      setJobs([]);
      setSelectedJob(null);
      setSelectedJobId(null);
      setResult(null);
      return;
    }
    loadCorpus(selectedCorpusId);
    loadJobs(selectedCorpusId);
  }, [selectedCorpusId]);

  useEffect(() => {
    if (!selectedJobId) {
      setSelectedJob(null);
      setResult(null);
      return;
    }
    loadJob(selectedJobId);
  }, [selectedJobId]);

  useEffect(() => {
    if (!selectedJob || TERMINAL.has(selectedJob.status)) return;
    const timer = setInterval(() => refreshJob(selectedJob.id, false), 10000);
    return () => clearInterval(timer);
  }, [selectedJob]);

  useEffect(() => {
    if (selectedJob?.status === "completed") {
      loadResult(selectedJob.id);
    }
  }, [selectedJob?.status, selectedJob?.annotation_count]);

  async function loadInitial() {
    try {
      const [cfg, corpusRows] = await Promise.all([api("/api/config"), api("/api/corpora")]);
      setConfig(cfg);
      setModel(localStorage.getItem("semantic-annotator-model") || cfg.default_model || "");
      setBasePrompt(localStorage.getItem("semantic-annotator-base-prompt") || cfg.default_system_prompt || "");
      setMaxLines(Number(localStorage.getItem("semantic-annotator-max-lines") || 60));
      setCorpora(corpusRows);
      if (corpusRows[0]) setSelectedCorpusId(corpusRows[0].id);
    } catch (err) {
      setError(err.message);
    }
  }

  async function loadCorpus(corpusId) {
    try {
      const corpus = await api(`/api/corpora/${corpusId}`);
      setSelectedCorpus(corpus);
      setMainTab("text");
    } catch (err) {
      setError(err.message);
    }
  }

  async function loadJobs(corpusId) {
    try {
      const rows = await api(`/api/jobs?corpus_id=${corpusId}`);
      setJobs(rows);
      if (rows[0]) {
        setSelectedJobId(rows[0].id);
      } else {
        setSelectedJobId(null);
        setSelectedJob(null);
        setResult(null);
      }
    } catch (err) {
      setError(err.message);
    }
  }

  async function loadJob(jobId) {
    try {
      const job = await api(`/api/jobs/${jobId}`);
      setSelectedJob(job);
      if (job.status !== "completed") setResult(null);
    } catch (err) {
      setError(err.message);
    }
  }

  async function loadResult(jobId) {
    try {
      setResult(await api(`/api/jobs/${jobId}/result`));
      setMainTab("annotations");
    } catch (err) {
      setError(err.message);
    }
  }

  function onFileChange(event) {
    const nextFile = event.target.files?.[0] || null;
    setFile(nextFile);
    if (nextFile && !title.trim()) setTitle(getFileStem(nextFile.name));
  }

  async function uploadCorpus(event) {
    event.preventDefault();
    if (!file) {
      setError("Выбери PDF или TXT файл.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      if (title.trim()) form.append("title", title.trim());
      if (includePages.trim()) form.append("include_pages", includePages.trim());
      const corpus = await api("/api/corpora/upload", { method: "POST", body: form });
      const rows = await api("/api/corpora");
      setCorpora(rows);
      setSelectedCorpusId(corpus.id);
      setTitle("");
      setIncludePages("");
      setFile(null);
      setShowImport(false);
      setProjectTab("texts");
      setMainTab("text");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteCorpus(corpusId) {
    const corpus = corpora.find((item) => item.id === corpusId);
    if (!corpus) return;
    if (!window.confirm(`Удалить текст "${corpus.title}" и все его разметки?`)) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/corpora/${corpusId}`, { method: "DELETE" });
      const rows = await api("/api/corpora");
      setCorpora(rows);
      if (selectedCorpusId === corpusId) {
        setSelectedCorpusId(rows[0]?.id || null);
        setMainTab("text");
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function createJob() {
    if (!selectedCorpusId) return;
    const activeJob = jobs.find((job) => !TERMINAL.has(job.status));
    if (
      activeJob &&
      !window.confirm(
        "Для этого текста уже есть незавершённая разметка. Запустить ещё одну? Будет создан второй batch и расход удвоится."
      )
    ) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const job = await api("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          corpus_id: selectedCorpusId,
          model,
          system_prompt: basePrompt,
          categories,
          max_lines_per_chunk: Number(maxLines),
        }),
      });
      await loadJobs(selectedCorpusId);
      setSelectedJobId(job.id);
      setSelectedJob(job);
      setResult(null);
      setMainTab("annotations");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function refreshJob(jobId = selectedJobId, showBusy = true) {
    if (!jobId) return;
    if (showBusy) setBusy(true);
    setError("");
    try {
      const job = await api(`/api/jobs/${jobId}/refresh`, { method: "POST" });
      setSelectedJob(job);
      await loadJobs(selectedCorpusId);
      if (job.status === "completed") await loadResult(job.id);
    } catch (err) {
      setError(err.message);
    } finally {
      if (showBusy) setBusy(false);
    }
  }

  function updateCategory(rowId, field, value) {
    setCategoryRows((rows) => rows.map((row) => (row.id === rowId ? { ...row, [field]: value } : row)));
  }

  function addCategory() {
    setCategoryRows((rows) => [...rows, { id: makeRowId(), name: "", description: "" }]);
  }

  function removeCategory(rowId) {
    setCategoryRows((rows) => rows.filter((row) => row.id !== rowId));
  }

  const visibleAnnotations = useMemo(() => {
    if (!result) return [];
    if (filter === "ALL") return result.annotations;
    return result.annotations.filter((item) => item.category_code === filter);
  }, [result, filter]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <h1>Семантическая разметка</h1>
          <p>Проект текстов, пользовательские категории и batch-разметка</p>
        </div>
        <div className={config?.openai_configured ? "status ok" : "status bad"}>
          {config?.openai_configured ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
          {config?.openai_configured ? "API подключен" : "API не подключен"}
        </div>
      </header>

      {error && (
        <div className="error">
          <AlertCircle size={18} />
          <span>{error}</span>
        </div>
      )}

      <main className="layout">
        <section className="panel controls">
          <div className="panel-title">
            <h2>Проект</h2>
            <button className="icon-button" onClick={() => setShowImport((value) => !value)} title="Новый текст">
              <Plus size={17} />
            </button>
          </div>

          <div className="side-tabs">
            <button className={projectTab === "texts" ? "active" : ""} onClick={() => setProjectTab("texts")}>
              <FileText size={16} />
              Тексты
            </button>
            <button className={projectTab === "categories" ? "active" : ""} onClick={() => setProjectTab("categories")}>
              <TableProperties size={16} />
              Категории
            </button>
            <button className={projectTab === "settings" ? "active" : ""} onClick={() => setProjectTab("settings")}>
              <Settings size={16} />
              Настройки
            </button>
          </div>

          {projectTab === "texts" && (
            <ProjectTextsPanel
              busy={busy}
              corpora={corpora}
              file={file}
              includePages={includePages}
              onDeleteCorpus={deleteCorpus}
              onFileChange={onFileChange}
              onUploadCorpus={uploadCorpus}
              selectedCorpusId={selectedCorpusId}
              setIncludePages={setIncludePages}
              setSelectedCorpusId={setSelectedCorpusId}
              setShowImport={setShowImport}
              setTitle={setTitle}
              showImport={showImport}
              title={title}
            />
          )}

          {projectTab === "categories" && (
            <CategoriesPanel
              categoryRows={categoryRows}
              onAdd={addCategory}
              onRemove={removeCategory}
              onUpdate={updateCategory}
            />
          )}

          {projectTab === "settings" && (
            <SettingsPanel
              basePrompt={basePrompt}
              defaultModel={config?.default_model || ""}
              defaultPrompt={config?.default_system_prompt || ""}
              maxLines={maxLines}
              model={model}
              setBasePrompt={setBasePrompt}
              setMaxLines={setMaxLines}
              setModel={setModel}
            />
          )}
        </section>

        <section className="panel workarea">
          <div className="section-head">
            <div>
              <h2>{selectedCorpus?.title || "Текст не выбран"}</h2>
              {selectedCorpus && (
                <p>
                  {selectedCorpus.source_filename}, {selectedCorpus.page_count} стр., {selectedCorpus.line_count} строк
                </p>
              )}
            </div>
            <div className="head-actions">
              <button
                className="secondary"
                onClick={() => refreshJob()}
                disabled={!selectedJobId || busy}
                title="Обновить статус разметки"
              >
                <RefreshCw size={17} />
                Обновить
              </button>
              <button className="primary" onClick={createJob} disabled={busy || !selectedCorpusId || categories.length === 0}>
                <Play size={17} />
                Запустить разметку
              </button>
            </div>
          </div>

          <div className="content-tabs">
            <button className={mainTab === "text" ? "active" : ""} onClick={() => setMainTab("text")}>
              Текст
            </button>
            <button className={mainTab === "annotations" ? "active" : ""} onClick={() => setMainTab("annotations")}>
              Разметки
            </button>
          </div>

          {mainTab === "text" && <CorpusPreview corpus={selectedCorpus} />}

          {mainTab === "annotations" && (
            <>
              <JobsPanel jobs={jobs} selectedJobId={selectedJobId} setSelectedJobId={setSelectedJobId} />

              {selectedJob && (
                <div className="job-meta">
                  <span>model: {selectedJob.model}</span>
                  <span>batch: {selectedJob.openai_batch_id || "не создан"}</span>
                  <span>chunks: {selectedJob.chunks?.length || 0}</span>
                  <span>annotations: {selectedJob.annotation_count || 0}</span>
                </div>
              )}

              {selectedJob && <BatchProgress job={selectedJob} corpus={selectedCorpus} />}

              {selectedJob?.parse_errors && <ParseErrors text={selectedJob.parse_errors} result={result} />}

              {result ? (
                <ResultView
                  result={result}
                  categoryMap={categoryMap}
                  filter={filter}
                  setFilter={setFilter}
                  visibleAnnotations={visibleAnnotations}
                />
              ) : (
                <div className="empty">Нет готовой разметки для выбранного текста.</div>
              )}
            </>
          )}
        </section>
      </main>
    </div>
  );
}

function ProjectTextsPanel({
  busy,
  corpora,
  file,
  includePages,
  onDeleteCorpus,
  onFileChange,
  onUploadCorpus,
  selectedCorpusId,
  setIncludePages,
  setSelectedCorpusId,
  setShowImport,
  setTitle,
  showImport,
  title,
}) {
  return (
    <div className="tab-panel">
      <div className="toolbar-row">
        <button className="secondary compact" onClick={() => setShowImport((value) => !value)}>
          <Plus size={16} />
          Новый текст
        </button>
      </div>

      {showImport && (
        <form onSubmit={onUploadCorpus} className="import-box">
          <label>
            Файл
            <input type="file" accept=".pdf,.txt,.md" onChange={onFileChange} />
          </label>
          {file && (
            <div className="file-chip">
              <Upload size={15} />
              <span>{file.name}</span>
            </div>
          )}
          <label>
            Название текста
            <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Название" />
          </label>
          <label>
            Страницы
            <input value={includePages} onChange={(event) => setIncludePages(event.target.value)} placeholder="3-110" />
          </label>
          <button className="primary" type="submit" disabled={busy || !file}>
            <Upload size={17} />
            Добавить текст
          </button>
        </form>
      )}

      <div className="list">
        {corpora.map((corpus) => (
          <div key={corpus.id} className={corpus.id === selectedCorpusId ? "row selected" : "row"}>
            <button className="row-main" onClick={() => setSelectedCorpusId(corpus.id)}>
              <FileText size={16} />
              <span>{corpus.title}</span>
              <small>{corpus.line_count} строк</small>
            </button>
            <button className="icon-button danger" onClick={() => onDeleteCorpus(corpus.id)} title="Удалить текст">
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function CategoriesPanel({ categoryRows, onAdd, onRemove, onUpdate }) {
  return (
    <div className="tab-panel">
      <div className="category-list">
        {categoryRows.map((row) => (
          <div className="category-card" key={row.id}>
            <div className="category-card-head">
              <input
                className="cat-name"
                value={row.name}
                placeholder="Название категории"
                onChange={(event) => onUpdate(row.id, "name", event.target.value)}
              />
              <button className="icon-button danger" onClick={() => onRemove(row.id)} title="Удалить категорию">
                <Trash2 size={16} />
              </button>
            </div>
            <textarea
              className="cat-desc"
              value={row.description}
              placeholder="Описание: что относится к этой категории"
              onChange={(event) => onUpdate(row.id, "description", event.target.value)}
            />
          </div>
        ))}
      </div>
      <button className="secondary compact" onClick={onAdd}>
        <Plus size={16} />
        Новая категория
      </button>
    </div>
  );
}

function SettingsPanel({ basePrompt, defaultModel, defaultPrompt, maxLines, model, setBasePrompt, setMaxLines, setModel }) {
  const options = useMemo(() => {
    const list = [...MODEL_OPTIONS];
    if (defaultModel && !list.includes(defaultModel)) list.unshift(defaultModel);
    return list;
  }, [defaultModel]);
  const [customModel, setCustomModel] = useState(() => Boolean(model) && !options.includes(model));

  function onModelSelect(value) {
    if (value === "__custom__") {
      setCustomModel(true);
    } else {
      setCustomModel(false);
      setModel(value);
    }
  }

  return (
    <div className="tab-panel stack">
      <label>
        Модель
        <select value={customModel ? "__custom__" : model} onChange={(event) => onModelSelect(event.target.value)}>
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
          <option value="__custom__">Другая модель…</option>
        </select>
      </label>
      {customModel && (
        <label>
          Название модели
          <input value={model} onChange={(event) => setModel(event.target.value)} placeholder="например, gpt-4.1" />
        </label>
      )}
      <label>
        Строк в чанке
        <input type="number" min="10" max="200" value={maxLines} onChange={(event) => setMaxLines(event.target.value)} />
      </label>
      <label>
        Базовый prompt
        <textarea
          className="prompt-editor"
          value={basePrompt}
          onChange={(event) => setBasePrompt(event.target.value)}
          spellCheck={false}
        />
      </label>
      <button className="secondary compact" onClick={() => setBasePrompt(defaultPrompt)} disabled={!defaultPrompt}>
        Сбросить prompt
      </button>
    </div>
  );
}

function JobsPanel({ jobs, selectedJobId, setSelectedJobId }) {
  if (!jobs.length) return <div className="empty compact-empty">Разметок пока нет.</div>;
  return (
    <div className="jobs">
      {jobs.map((job) => (
        <button
          key={job.id}
          className={job.id === selectedJobId ? "job selected" : "job"}
          onClick={() => setSelectedJobId(job.id)}
        >
          <span>{job.title}</span>
          <StatusBadge status={job.status} />
        </button>
      ))}
    </div>
  );
}

function StatusBadge({ status }) {
  return <span className={`badge ${status}`}>{status}</span>;
}

function BatchProgress({ job, corpus }) {
  const counts = job.request_counts || {};
  const total = Number(counts.total || job.chunks?.length || 0);
  const completed = Number(counts.completed || (job.status === "completed" ? total : 0));
  const failed = Number(counts.failed || 0);
  const done = Math.min(total, completed + failed);
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  const approxLines = corpus?.line_count && total > 0 ? Math.round((done / total) * corpus.line_count) : 0;

  return (
    <div className="batch-progress">
      <div className="progress-bar" aria-label="Batch progress">
        <span style={{ width: `${percent}%` }} />
      </div>
      <div className="progress-text">
        <span>{percent}%</span>
        <span>
          chunks {done}/{total || "?"}
          {failed ? `, failed ${failed}` : ""}
        </span>
        {corpus?.line_count ? <span>примерно строк {approxLines}/{corpus.line_count}</span> : null}
      </div>
    </div>
  );
}

function CorpusPreview({ corpus }) {
  if (!corpus) return <div className="empty">Выбери текст в проекте.</div>;
  return (
    <div className="preview">
      {corpus.lines.slice(0, 220).map((line) => (
        <div key={line.line_no} className="text-line">
          <span className="line-no">{line.line_no}</span>
          <span className="page-no">{line.page_no ? `с.${line.page_no}` : ""}</span>
          <span>{line.text}</span>
        </div>
      ))}
      {corpus.lines.length > 220 && <div className="more">Показаны первые 220 строк из {corpus.lines.length}.</div>}
    </div>
  );
}

function ResultView({ result, categoryMap, filter, setFilter, visibleAnnotations }) {
  const annotationsByLine = useMemo(() => {
    const map = new Map();
    for (const annotation of result.annotations) {
      if (!map.has(annotation.line_no)) map.set(annotation.line_no, []);
      map.get(annotation.line_no).push(annotation);
    }
    return map;
  }, [result.annotations]);

  const lineMap = useMemo(() => new Map(result.lines.map((line) => [line.line_no, line])), [result.lines]);
  const sortedCounts = useMemo(
    () => Object.entries(result.category_counts).sort((a, b) => b[1] - a[1]),
    [result.category_counts]
  );

  return (
    <div className="result-grid">
      <aside className="panel-lite">
        <button
          className="secondary compact export-btn"
          onClick={() => exportAnnotationsCsv(result, categoryMap)}
          disabled={!result.annotations.length}
          title="Скачать разметку в CSV (Excel, OpenOffice)"
        >
          <Download size={15} />
          Экспорт CSV
        </button>

        <div className="filter-head">
          <Filter size={17} />
          <select value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option value="ALL">Все категории</option>
            {Array.from(categoryMap.values()).map((category) => (
              <option key={category.code} value={category.code}>
                {category.name}
              </option>
            ))}
          </select>
        </div>

        <div className="counts">
          {sortedCounts.map(([code, count]) => {
            const category = categoryMap.get(code);
            return (
              <button key={code} className="count-row" onClick={() => setFilter(code)}>
                <span className="swatch" style={{ background: category?.color || "#e5e7eb" }} />
                <span>{category?.name || code}</span>
                <strong>{count}</strong>
              </button>
            );
          })}
        </div>

        <p className="lite-section-title">Вхождения{filter !== "ALL" ? "" : " (все)"}</p>
        <div className="occurrences">
          {visibleAnnotations.slice(0, 250).map((annotation) => {
            const category = categoryMap.get(annotation.category_code);
            const line = lineMap.get(annotation.line_no);
            return (
              <a key={annotation.id} href={`#line-${annotation.line_no}`}>
                <span className="occ-cat">{category?.name || annotation.category_code}</span>
                <span className="occ-text" title={line ? spanText(line, annotation) : ""}>
                  {line ? spanText(line, annotation) : "—"}
                </span>
                <small>стр. {annotation.line_no}</small>
              </a>
            );
          })}
          {visibleAnnotations.length > 250 && (
            <small className="more">Показаны первые 250 из {visibleAnnotations.length}.</small>
          )}
        </div>
      </aside>

      <div className="annotated-text">
        {result.lines.map((line) => (
          <AnnotatedLine
            key={line.line_no}
            line={line}
            annotations={annotationsByLine.get(line.line_no) || []}
            categoryMap={categoryMap}
            filter={filter}
          />
        ))}
      </div>
    </div>
  );
}

function AnnotatedLine({ line, annotations, categoryMap, filter }) {
  const annotationForWord = new Map();
  for (const annotation of annotations) {
    for (let index = annotation.start_word; index <= annotation.end_word; index += 1) {
      if (!annotationForWord.has(index)) annotationForWord.set(index, annotation);
    }
  }

  const parts = [];
  let cursor = 0;
  for (const word of line.words) {
    if (word.start > cursor) {
      parts.push(<span key={`t-${cursor}`}>{line.text.slice(cursor, word.start)}</span>);
    }
    const annotation = annotationForWord.get(word.index);
    const active = annotation && (filter === "ALL" || annotation.category_code === filter);
    const category = annotation ? categoryMap.get(annotation.category_code) : null;
    parts.push(
      <span
        key={`w-${word.index}`}
        className={active ? "hl active" : annotation ? "hl muted" : ""}
        style={active ? { background: category?.color || "#e5e7eb" } : undefined}
        title={annotation ? category?.name || annotation.category_code : undefined}
      >
        {line.text.slice(word.start, word.end)}
      </span>
    );
    cursor = word.end;
  }
  if (cursor < line.text.length) parts.push(<span key="tail">{line.text.slice(cursor)}</span>);

  return (
    <div id={`line-${line.line_no}`} className="text-line annotated">
      <span className="line-no">{line.line_no}</span>
      <span className="page-no">{line.page_no ? `с.${line.page_no}` : ""}</span>
      <span className="line-body">{parts}</span>
    </div>
  );
}
