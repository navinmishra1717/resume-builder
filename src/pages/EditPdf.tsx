import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { saveAs } from "file-saver";
import { toast } from "sonner";
import {
  ArrowLeft,
  Bold,
  Download,
  FilePen,
  Italic,
  Loader2,
  Lock,
  Minus,
  MousePointerClick,
  Plus,
  RotateCcw,
  Trash2,
  Type,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  EditableText,
  EditorPage,
  FontFamily,
  LoadedPdf,
  exportEditedPdf,
  loadPdf,
  newId,
} from "@/lib/pdfEditor";

const CSS_FONTS: Record<FontFamily, string> = {
  sans: "Helvetica, Arial, sans-serif",
  serif: "'Times New Roman', Times, serif",
  mono: "'Courier New', Courier, monospace",
};

/** Distance from the top of a 1.2 line-height box to the text baseline, in ems. */
const BASELINE_OFFSET = 0.87;
const MAX_SCALE = 1.5;

type Patch = Partial<Omit<EditableText, "id">>;

/* ───────────────────────── Upload ───────────────────────── */

function UploadZone({
  onFile,
  progress,
}: {
  onFile: (file: File) => void;
  progress: string | null;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const pick = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      toast.error("Please choose a PDF file.");
      return;
    }
    onFile(file);
  };

  return (
    <main className="flex-1 flex flex-col items-center justify-center text-center px-6 py-16">
      <div className="inline-flex items-center gap-2 bg-accent text-accent-foreground text-xs font-semibold px-3 py-1 rounded-full mb-6">
        <Lock className="w-3 h-3" />
        Your file never leaves your browser
      </div>
      <h1 className="text-4xl md:text-5xl font-black tracking-tighter text-foreground max-w-xl leading-none mb-4">
        Edit any <span className="text-primary">PDF</span>
      </h1>
      <p className="text-muted-foreground text-lg max-w-md mb-10">
        Upload a PDF, click on text to change it, add new text, then download the result.
      </p>

      <button
        type="button"
        disabled={!!progress}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          pick(e.dataTransfer.files);
        }}
        className={cn(
          "w-full max-w-xl rounded-xl border-2 border-dashed bg-surface px-6 py-14 transition-colors shadow-card",
          "flex flex-col items-center gap-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          dragging ? "border-primary bg-accent/60" : "border-border hover:border-primary/60",
        )}
      >
        {progress ? (
          <>
            <Loader2 className="w-10 h-10 text-primary animate-spin" />
            <span className="font-semibold text-foreground">{progress}</span>
          </>
        ) : (
          <>
            <div className="w-14 h-14 rounded-full bg-accent flex items-center justify-center">
              <Upload className="w-6 h-6 text-primary" />
            </div>
            <span className="font-semibold text-foreground">
              Drop your PDF here or <span className="text-primary">browse</span>
            </span>
            <span className="text-sm text-muted-foreground">Works best with text-based PDFs</span>
          </>
        )}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          pick(e.target.files);
          e.target.value = "";
        }}
      />

      <div className="mt-12 grid grid-cols-1 sm:grid-cols-3 gap-4 w-full max-w-xl text-left">
        {[
          { icon: Upload, title: "1. Upload", desc: "Pick any text-based PDF." },
          { icon: MousePointerClick, title: "2. Edit", desc: "Click text to rewrite or restyle it." },
          { icon: Download, title: "3. Download", desc: "Save your edited PDF." },
        ].map(({ icon: Icon, title, desc }) => (
          <div key={title} className="p-4 bg-surface border border-border rounded-lg">
            <Icon className="w-4 h-4 text-primary mb-2" />
            <h3 className="font-semibold text-sm text-foreground">{title}</h3>
            <p className="text-xs text-muted-foreground">{desc}</p>
          </div>
        ))}
      </div>
    </main>
  );
}

/* ───────────────────────── Text overlay ───────────────────────── */

function TextBox({
  item,
  page,
  scale,
  selected,
  autoFocus,
  onSelect,
  onChange,
}: {
  item: EditableText;
  page: EditorPage;
  scale: number;
  selected: boolean;
  autoFocus: boolean;
  onSelect: () => void;
  onChange: (patch: Patch) => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [vx, vy] = page.viewport.convertToViewportPoint(item.x, item.y);

  // Uncontrolled contentEditable: only push text in when it changed from outside (e.g. reset).
  useLayoutEffect(() => {
    if (ref.current && ref.current.textContent !== item.text) ref.current.textContent = item.text;
  }, [item.text]);

  useEffect(() => {
    if (!autoFocus || !ref.current) return;
    ref.current.focus();
    const range = document.createRange();
    range.selectNodeContents(ref.current);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }, [autoFocus]);

  const box = {
    left: vx * scale,
    top: (vy - item.fontSize * BASELINE_OFFSET) * scale,
    height: item.fontSize * 1.2 * scale,
  };

  if (item.deleted) {
    return (
      <div
        className="absolute pointer-events-none"
        style={{ ...box, width: (item.width + 2) * scale, background: item.bgColor }}
      />
    );
  }

  const visible = selected || item.modified;
  return (
    <span
      ref={ref}
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck={false}
      onFocus={onSelect}
      onMouseDown={(e) => e.stopPropagation()}
      onInput={(e) =>
        onChange({ text: e.currentTarget.textContent ?? "", modified: true })
      }
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === "Escape") {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      className={cn(
        "absolute whitespace-pre outline-none rounded-[2px] cursor-text transition-shadow",
        selected
          ? "ring-2 ring-primary z-20"
          : "hover:ring-1 hover:ring-primary/70 hover:bg-primary/5 z-10",
      )}
      style={{
        ...box,
        minWidth: Math.max(item.width, 4) * scale,
        fontSize: item.fontSize * scale,
        lineHeight: 1.2,
        fontFamily: CSS_FONTS[item.fontFamily],
        fontWeight: item.bold ? 700 : 400,
        fontStyle: item.italic ? "italic" : "normal",
        color: visible ? item.color : "transparent",
        background: visible && !item.isNew ? item.bgColor : undefined,
        caretColor: item.color,
      }}
    />
  );
}

function TextToolbar({
  item,
  page,
  scale,
  onChange,
  onDelete,
}: {
  item: EditableText;
  page: EditorPage;
  scale: number;
  onChange: (patch: Patch) => void;
  onDelete: () => void;
}) {
  const [vx, vy] = page.viewport.convertToViewportPoint(item.x, item.y);
  const top = (vy - item.fontSize * BASELINE_OFFSET) * scale;
  const below = top < 48;
  const keepFocus = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };
  const setSize = (delta: number) =>
    onChange({ fontSize: Math.max(4, Math.min(96, Math.round((item.fontSize + delta) * 2) / 2)), modified: true });

  const iconBtn =
    "h-7 w-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground";

  return (
    <div
      onMouseDown={keepFocus}
      className="absolute z-30 flex items-center gap-0.5 bg-surface border border-border rounded-lg shadow-card p-1 animate-in fade-in-0 zoom-in-95"
      style={{
        left: Math.max(0, Math.min(vx * scale, page.width * scale - 340)),
        top: below ? top + item.fontSize * 1.2 * scale + 6 : top - 42,
      }}
    >
      <button type="button" className={iconBtn} onClick={() => setSize(-0.5)} title="Smaller">
        <Minus className="w-3.5 h-3.5" />
      </button>
      <span className="text-xs font-medium tabular-nums w-9 text-center text-foreground">
        {Number(item.fontSize.toFixed(1))}pt
      </span>
      <button type="button" className={iconBtn} onClick={() => setSize(0.5)} title="Larger">
        <Plus className="w-3.5 h-3.5" />
      </button>
      <span className="w-px h-5 bg-border mx-1" />
      <button
        type="button"
        className={cn(iconBtn, item.bold && "bg-accent text-primary")}
        onClick={() => onChange({ bold: !item.bold, modified: true })}
        title="Bold"
      >
        <Bold className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        className={cn(iconBtn, item.italic && "bg-accent text-primary")}
        onClick={() => onChange({ italic: !item.italic, modified: true })}
        title="Italic"
      >
        <Italic className="w-3.5 h-3.5" />
      </button>
      <select
        value={item.fontFamily}
        onChange={(e) => onChange({ fontFamily: e.target.value as FontFamily, modified: true })}
        onMouseDown={(e) => e.stopPropagation()}
        className="h-7 text-xs bg-transparent rounded-md px-1 text-foreground hover:bg-muted outline-none"
        title="Font"
      >
        <option value="sans">Sans</option>
        <option value="serif">Serif</option>
        <option value="mono">Mono</option>
      </select>
      <label
        className={cn(iconBtn, "cursor-pointer relative")}
        title="Text colour"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <span className="w-4 h-4 rounded-full border border-border" style={{ background: item.color }} />
        <input
          type="color"
          value={item.color}
          onChange={(e) => onChange({ color: e.target.value, modified: true })}
          className="absolute inset-0 opacity-0 cursor-pointer"
        />
      </label>
      <span className="w-px h-5 bg-border mx-1" />
      <button
        type="button"
        className={cn(iconBtn, "hover:bg-destructive/10 hover:text-destructive")}
        onClick={onDelete}
        title="Delete text"
      >
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

/* ───────────────────────── Page ───────────────────────── */

export default function EditPdf() {
  const [fileName, setFileName] = useState("");
  const [pdf, setPdf] = useState<LoadedPdf | null>(null);
  const [items, setItems] = useState<EditableText[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [addMode, setAddMode] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [containerWidth, setContainerWidth] = useState(0);
  const mainRef = useRef<HTMLElement>(null);

  const editCount = useMemo(() => items.filter((i) => i.modified || i.deleted).length, [items]);

  const handleFile = async (file: File) => {
    setProgress("Reading PDF…");
    try {
      const loaded = await loadPdf(file, (p, total) => setProgress(`Preparing page ${p} of ${total}…`));
      if (!loaded.items.length) {
        toast.warning("No editable text found", {
          description: "This looks like a scanned PDF. You can still add new text on top.",
        });
      }
      setPdf(loaded);
      setItems(loaded.items);
      setFileName(file.name);
      setSelectedId(null);
    } catch (err) {
      console.error(err);
      toast.error("Couldn't open this PDF", {
        description: "It may be password-protected or damaged.",
      });
    } finally {
      setProgress(null);
    }
  };

  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const obs = new ResizeObserver(() => setContainerWidth(el.clientWidth));
    obs.observe(el);
    return () => obs.disconnect();
  }, [pdf]);

  // Warn before losing unsaved edits.
  useEffect(() => {
    if (!editCount) return;
    const handler = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [editCount]);

  const updateItem = useCallback((id: string, patch: Patch) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  }, []);

  const deleteItem = (id: string) => {
    setItems((prev) =>
      prev
        .filter((it) => !(it.id === id && it.isNew))
        .map((it) => (it.id === id ? { ...it, deleted: true, modified: true } : it)),
    );
    setSelectedId(null);
  };

  const handlePageMouseDown = (page: EditorPage, scale: number, e: React.MouseEvent<HTMLDivElement>) => {
    if (!addMode) {
      setSelectedId(null);
      return;
    }
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const fontSize = 12;
    const px = (e.clientX - rect.left) / scale;
    const py = (e.clientY - rect.top) / scale + fontSize * BASELINE_OFFSET;
    const [x, y] = page.viewport.convertToPdfPoint(px, py);
    const id = newId();
    setItems((prev) => [
      ...prev,
      {
        id,
        pageIndex: page.index,
        original: "",
        text: "New text",
        x,
        y,
        width: 0,
        fontSize,
        fontFamily: "sans",
        bold: false,
        italic: false,
        color: "#111827",
        bgColor: "#ffffff",
        isNew: true,
        deleted: false,
        modified: true,
      },
    ]);
    setSelectedId(id);
    setFocusId(id);
    setAddMode(false);
  };

  const handleReset = () => {
    if (!pdf) return;
    setItems(pdf.items);
    setSelectedId(null);
    toast.success("All changes reverted");
  };

  const handleNewFile = () => {
    if (editCount && !window.confirm("Discard your edits and open another PDF?")) return;
    setPdf(null);
    setItems([]);
    setSelectedId(null);
    setAddMode(false);
  };

  const handleDownload = async () => {
    if (!pdf) return;
    setExporting(true);
    try {
      const out = await exportEditedPdf(pdf.bytes, items);
      const base = fileName.replace(/\.pdf$/i, "") || "document";
      saveAs(new Blob([out as BlobPart], { type: "application/pdf" }), `${base}-edited.pdf`);
      toast.success("PDF downloaded");
    } catch (err) {
      console.error(err);
      toast.error("Export failed", { description: "Something went wrong while saving the PDF." });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col">
      {/* ── Header ── */}
      <header className="sticky top-0 z-50 bg-surface border-b border-border">
        <div className="max-w-screen-lg mx-auto px-3 sm:px-4 h-14 flex items-center gap-2">
          <Button variant="ghost" size="sm" asChild className="gap-1.5 text-muted-foreground shrink-0">
            <Link to="/">
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Home</span>
            </Link>
          </Button>
          <div className="flex items-center gap-1.5 font-semibold min-w-0">
            <FilePen className="w-4 h-4 text-primary shrink-0" />
            <span className="text-sm whitespace-nowrap">PDF Editor</span>
            {pdf && (
              <span className="hidden md:inline text-xs font-normal text-muted-foreground truncate max-w-[200px]">
                · {fileName}
              </span>
            )}
          </div>

          {pdf && (
            <div className="flex items-center gap-1.5 sm:gap-2 ml-auto">
              <Button
                variant={addMode ? "default" : "outline"}
                size="sm"
                onClick={() => setAddMode((v) => !v)}
                className="gap-1.5 px-2 sm:px-3"
                title="Add text"
              >
                <Type className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Add text</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleReset}
                disabled={!editCount}
                className="gap-1.5 px-2 sm:px-3"
                title="Revert all changes"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Reset</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleNewFile}
                className="gap-1.5 px-2 sm:px-3"
                title="Open another PDF"
              >
                <Upload className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">New file</span>
              </Button>
              <Button size="sm" onClick={handleDownload} disabled={exporting} className="gap-1.5 px-2 sm:px-3">
                {exporting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">Download PDF</span>
                {editCount > 0 && (
                  <span className="ml-0.5 rounded-full bg-primary-foreground/20 px-1.5 text-[10px] font-semibold">
                    {editCount}
                  </span>
                )}
              </Button>
            </div>
          )}
        </div>
      </header>

      {!pdf ? (
        <UploadZone onFile={handleFile} progress={progress} />
      ) : (
        <main
          ref={mainRef}
          className="flex-1 flex flex-col items-center gap-6 py-6 px-2 sm:px-4"
          onMouseDown={() => setSelectedId(null)}
        >
          <div className="text-xs text-muted-foreground bg-surface border border-border rounded-full px-3 py-1 flex items-center gap-1.5">
            {addMode ? (
              <>
                <Type className="w-3 h-3 text-primary" />
                Click anywhere on a page to place new text
              </>
            ) : (
              <>
                <MousePointerClick className="w-3 h-3 text-primary" />
                Click any text to edit it · press Enter when done
              </>
            )}
          </div>

          {pdf.pages.map((page) => {
            const scale = containerWidth
              ? Math.min(MAX_SCALE, (containerWidth - 16) / page.width)
              : 1;
            const selected = items.find((i) => i.id === selectedId && i.pageIndex === page.index);
            return (
              <div key={page.index} className="flex flex-col items-center gap-2">
                <div
                  className={cn(
                    "relative bg-white shadow-resume select-none",
                    addMode ? "cursor-crosshair" : "cursor-default",
                  )}
                  style={{ width: page.width * scale, height: page.height * scale }}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    handlePageMouseDown(page, scale, e);
                  }}
                >
                  <img
                    src={page.imageUrl}
                    alt={`Page ${page.index + 1}`}
                    draggable={false}
                    className="absolute inset-0 w-full h-full pointer-events-none"
                  />
                  {items
                    .filter((it) => it.pageIndex === page.index)
                    .map((it) => (
                      <TextBox
                        key={it.id}
                        item={it}
                        page={page}
                        scale={scale}
                        selected={it.id === selectedId}
                        autoFocus={it.id === focusId}
                        onSelect={() => setSelectedId(it.id)}
                        onChange={(patch) => updateItem(it.id, patch)}
                      />
                    ))}
                  {selected && !selected.deleted && (
                    <TextToolbar
                      item={selected}
                      page={page}
                      scale={scale}
                      onChange={(patch) => updateItem(selected.id, patch)}
                      onDelete={() => deleteItem(selected.id)}
                    />
                  )}
                </div>
                <span className="text-[11px] text-muted-foreground">
                  Page {page.index + 1} of {pdf.pages.length}
                </span>
              </div>
            );
          })}
        </main>
      )}
    </div>
  );
}
