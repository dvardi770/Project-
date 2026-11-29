'use client';

/**
 * Adds many CAD files at once: picked one by one, as a whole folder (sub-folders included), or
 * dropped onto the page. Files are fingerprinted here first (SHA-256), and the library is asked
 * which it already has, so the same file is never sent twice. The rest go up two at a time, and
 * each comes back with what became of it.
 */
import { useRouter } from 'next/navigation';
import { useRef, useState, type DragEvent } from 'react';

type Kind = 'RING' | 'BAND' | 'AUTO';

interface Outcome {
  name: string;
  status: 'READY' | 'CHECK_KIND' | 'DUPLICATE' | 'NOT_A_RING' | 'UNREADABLE';
  kind: 'RING' | 'BAND' | 'OTHER';
  reason: string;
  alreadyHad?: boolean;
  duplicateOf?: string;
}

interface Item {
  file: File;
  folder: string;
}

interface Line {
  name: string;
  text: string;
  tone: '' | 'ok' | 'warn' | 'danger';
}

const BATCH = 25;
const AT_ONCE = 2;

const dirOf = (path: string) => path.split('/').slice(0, -1).join('/');

async function hashOf(file: File): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Every file inside dropped folders (browsers hand folders over as entries). */
async function filesFromDrop(e: DragEvent): Promise<Item[]> {
  const items: Item[] = [];
  const walk = async (entry: FileSystemEntry | null, path: string): Promise<void> => {
    if (!entry) return;
    if (entry.isFile) {
      const file = await new Promise<File>((ok, fail) => (entry as FileSystemFileEntry).file(ok, fail));
      items.push({ file, folder: path });
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      const here = path ? `${path}/${entry.name}` : entry.name;
      // readEntries hands back at most 100 at a time.
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail));
        if (!batch.length) break;
        for (const child of batch) await walk(child, here);
      }
    }
  };
  const entries = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry?.() ?? null);
  if (entries.some(Boolean)) for (const entry of entries) await walk(entry, '');
  else for (const file of e.dataTransfer.files) items.push({ file, folder: '' });
  return items;
}

function describe(o: Outcome): Line {
  const what = o.kind === 'RING' ? 'ring' : 'band';
  if (o.alreadyHad) return { name: o.name, text: 'Already in your library (the same file)', tone: '' };
  switch (o.status) {
    case 'READY':
      return { name: o.name, text: `Added as a ${what} (${o.reason})`, tone: 'ok' };
    case 'CHECK_KIND':
      return { name: o.name, text: `Added, but it reads as a ${what}: check it below`, tone: 'warn' };
    case 'DUPLICATE':
      return { name: o.name, text: `Skipped: the same design as “${o.duplicateOf ?? 'another file'}”`, tone: '' };
    case 'NOT_A_RING':
      return { name: o.name, text: `Skipped: not a ring or band (${o.reason})`, tone: 'warn' };
    default:
      return { name: o.name, text: `Skipped: ${o.reason}`, tone: 'danger' };
  }
}

export function Uploader() {
  const router = useRouter();
  const [kind, setKind] = useState<Kind>('AUTO');
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [done, setDone] = useState(0);
  const [total, setTotal] = useState(0);
  const [tally, setTally] = useState({ added: 0, check: 0, same: 0, skipped: 0, failed: 0 });
  const [lines, setLines] = useState<Line[]>([]);
  const [message, setMessage] = useState('');
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  async function run(all: Item[]) {
    const items = all.filter((i) => /\.3dm$/i.test(i.file.name));
    const ignored = all.length - items.length;
    if (!items.length) {
      setMessage(all.length ? `None of the ${all.length} files is a .3dm file.` : 'No files were chosen.');
      return;
    }
    setBusy(true);
    setDone(0);
    setTotal(items.length);
    setLines([]);
    setMessage(ignored ? `Left out ${ignored === 1 ? '1 file that is' : `${ignored} files that are`} not .3dm.` : '');
    const count = { added: 0, check: 0, same: 0, skipped: 0, failed: 0 };
    const note = (line: Line, bucket: keyof typeof count) => {
      count[bucket] += 1;
      setTally({ ...count });
      setLines((l) => [line, ...l].slice(0, 200));
      setDone((d) => d + 1);
    };
    const record = (o: Outcome) => {
      const bucket = o.alreadyHad ? 'same' : o.status === 'READY' ? 'added' : o.status === 'CHECK_KIND' ? 'check' : 'skipped';
      note(describe(o), bucket);
    };

    try {
      for (let start = 0; start < items.length; start += BATCH) {
        const batch = items.slice(start, start + BATCH);
        const hashes: string[] = [];
        for (const item of batch) hashes.push(await hashOf(item.file));
        const res = await fetch('/api/designs/check', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ hashes }),
        });
        if (res.status === 401) throw new Error('You were signed out. Sign in again and add the files again: nothing is added twice.');
        const known: Record<string, Outcome> = res.ok ? ((await res.json()) as { known: Record<string, Outcome> }).known : {};
        const queue = batch.map((item, k) => ({ item, hash: hashes[k]! })).filter(({ hash }) => {
          const had = known[hash];
          if (had) record(had);
          return !had;
        });
        const worker = async () => {
          for (let next = queue.shift(); next; next = queue.shift()) {
            const { item } = next;
            const name = item.file.name.replace(/\.3dm$/i, '');
            let outcome: Outcome | null = null;
            let error = '';
            for (let attempt = 0; attempt < 3 && !outcome; attempt++) {
              try {
                const form = new FormData();
                form.set('file', item.file);
                form.set('folder', item.folder);
                form.set('kind', kind);
                const r = await fetch('/api/designs/upload', { method: 'POST', body: form });
                const body = (await r.json().catch(() => ({}))) as Outcome & { error?: string };
                if (r.ok) outcome = body;
                else {
                  error = body.error ?? `failed (${r.status})`;
                  if (r.status < 500) break;
                }
              } catch {
                error = 'the connection dropped';
              }
            }
            if (outcome) record(outcome);
            else note({ name, text: `Not added: ${error}`, tone: 'danger' }, 'failed');
          }
        };
        await Promise.all(Array.from({ length: AT_ONCE }, worker));
        if (start + BATCH < items.length) router.refresh();
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Something went wrong. Add the files again: nothing is added twice.');
    } finally {
      setBusy(false);
      router.refresh();
    }
  }

  const pick = (list: FileList | null) => {
    if (!list) return;
    void run([...list].map((file) => ({ file, folder: dirOf((file as File & { webkitRelativePath?: string }).webkitRelativePath ?? '') })));
  };

  return (
    <section className="card uploader" aria-labelledby="add-designs">
      <h2 id="add-designs">Add designs</h2>
      <fieldset className="kind-choice" disabled={busy}>
        <legend>These files are</legend>
        {(
          [
            ['RING', 'Rings'],
            ['BAND', 'Bands'],
            ['AUTO', 'Mixed: tell them apart for me'],
          ] as const
        ).map(([value, label]) => (
          <label key={value}>
            <input type="radio" name="kind" value={value} checked={kind === value} onChange={() => setKind(value)} /> {label}
          </label>
        ))}
      </fieldset>

      <div
        className={`dropzone${over ? ' over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (!busy) void filesFromDrop(e).then(run);
        }}
      >
        <p>Drop .3dm files or whole folders here</p>
        <div className="row-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => folderInput.current?.click()}>
            Choose a folder
          </button>
          <button type="button" className="btn ghost" disabled={busy} onClick={() => filesInput.current?.click()}>
            Choose files
          </button>
        </div>
        <input ref={filesInput} type="file" accept=".3dm" multiple hidden onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />
        <input
          ref={folderInput}
          type="file"
          multiple
          hidden
          // Folder picking is not in React's input types.
          {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
          onChange={(e) => { pick(e.target.files); e.target.value = ''; }}
        />
        <p className="muted small" style={{ margin: 0 }}>
          The same file is never added twice, and copies of a design already in the library are skipped. Files that
          are not rings or bands are left out.
        </p>
      </div>

      {total ? (
        <div className="upload-progress" role="status" aria-live="polite">
          <div className="progress" aria-hidden="true">
            <i style={{ width: `${Math.round((done / total) * 100)}%` }} />
          </div>
          <p className="small" style={{ margin: 0 }}>
            {busy ? `Checking ${done} of ${total}…` : `Done: ${total} files checked.`} {tally.added} added
            {tally.check ? `, ${tally.check} to check` : ''}, {tally.same} already there, {tally.skipped} skipped
            {tally.failed ? `, ${tally.failed} not added` : ''}.
          </p>
        </div>
      ) : null}
      {message ? (
        <p className="notice warn" role="alert">
          {message}
        </p>
      ) : null}
      {lines.length ? (
        <ul className="upload-log">
          {lines.map((l, k) => (
            <li key={`${k}-${l.name}`} className={l.tone}>
              <strong>{l.name}</strong> {l.text}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
