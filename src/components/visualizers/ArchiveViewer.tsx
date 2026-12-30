import {Archive, FileText, Folder, Search} from 'lucide-react';
import JSZip from 'jszip';
import {useEffect, useMemo, useState} from 'react';
import {formatFileSize, getFileExtension} from '../../utils/fileTypes.ts';
import {tr, useLanguage} from '../../i18n/index.tsx';

interface ArchiveViewerProps {
  url: string;
  fileName: string;
}

interface ArchiveEntry {
  path: string;
  isDir: boolean;
  size: number;
  readText?: () => Promise<string>;
}

function parseTarBuffer(buffer: ArrayBuffer): ArchiveEntry[] {
  const bytes = new Uint8Array(buffer);
  const entries: ArchiveEntry[] = [];
  const decoder = new TextDecoder('utf-8');
  let offset = 0;

  while (offset + 512 <= bytes.length) {
    const header = bytes.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;

    const nameRaw = decoder.decode(header.subarray(0, 100)).replace(/\0.*$/, '');
    const prefixRaw = decoder.decode(header.subarray(345, 500)).replace(/\0.*$/, '');
    const fullName = prefixRaw ? `${prefixRaw}/${nameRaw}` : nameRaw;
    const sizeStr = decoder.decode(header.subarray(124, 136)).replace(/\0.*$/, '').trim();
    const size = parseInt(sizeStr || '0', 8) || 0;
    const typeFlag = String.fromCharCode(header[156]);
    offset += 512;

    if (fullName) {
      const dataSlice = bytes.subarray(offset, offset + size);
      entries.push({
        path: fullName,
        isDir: typeFlag === '5' || fullName.endsWith('/'),
        size,
        readText: async () => decoder.decode(dataSlice),
      });
    }
    offset += Math.ceil(size / 512) * 512;
  }
  return entries;
}

export function ArchiveViewer({url, fileName}: ArchiveViewerProps) {
  const {t} = useLanguage();
  const ext = getFileExtension(fileName || url);
  const [entries, setEntries] = useState<ArchiveEntry[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState('');
  const [previewEntry, setPreviewEntry] = useState<{path: string; text: string} | null>(null);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setPreviewEntry(null);

    const load = async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(tr('Kon archief niet ophalen.', 'Could not fetch archive.'));
      let buf = await res.arrayBuffer();

      if (ext === '.gz' || ext === '.tgz') {
        if (typeof DecompressionStream === 'undefined') {
          throw new Error(
            tr(
              'Gzip-decompressie wordt niet ondersteund door deze browser.',
              'Gzip decompression is not supported by this browser.',
            ),
          );
        }
        const ds = new DecompressionStream('gzip');
        const decompressedStream = new Response(buf).body!.pipeThrough(ds);
        buf = await new Response(decompressedStream).arrayBuffer();
        if (ext === '.tgz' || fileName.toLowerCase().endsWith('.tar.gz')) {
          const tarEntries = parseTarBuffer(buf);
          if (!cancelled) {
            setEntries(tarEntries);
            setStatus('ready');
          }
          return;
        }
        const text = new TextDecoder().decode(buf.slice(0, 200_000));
        if (!cancelled) {
          setEntries([
            {
              path: fileName.replace(/\.gz$/i, '') || tr('uitgepakt', 'extracted'),
              isDir: false,
              size: buf.byteLength,
              readText: async () => text,
            },
          ]);
          setPreviewEntry({
            path: fileName.replace(/\.gz$/i, '') || tr('uitgepakt', 'extracted'),
            text,
          });
          setStatus('ready');
        }
        return;
      }

      if (ext === '.tar') {
        const tarEntries = parseTarBuffer(buf);
        if (!cancelled) {
          setEntries(tarEntries);
          setStatus('ready');
        }
        return;
      }

      const zip = await JSZip.loadAsync(buf);
      const list: ArchiveEntry[] = Object.values(zip.files).map((file) => {
        const rec = file as unknown as {_data?: {uncompressedSize?: number}};
        const uncompressedSize = rec._data?.uncompressedSize ?? 0;
        return {
          path: file.name,
          isDir: file.dir,
          size: uncompressedSize,
          readText: file.dir ? undefined : () => file.async('string'),
        };
      });
      list.sort((a, b) => a.path.localeCompare(b.path));
      if (!cancelled) {
        setEntries(list);
        setStatus('ready');
      }
    };

    load().catch((err) => {
      if (!cancelled) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : tr(
                'Dit archiefformaat kon niet in de browser worden uitgepakt. Gebruik de downloadknop.',
                'This archive format could not be extracted in the browser. Use the download button.',
              ),
        );
        setStatus('error');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [url, ext, fileName]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.path.toLowerCase().includes(q));
  }, [entries, search]);

  const totalSize = useMemo(
    () => entries.reduce((sum, e) => sum + (e.isDir ? 0 : e.size), 0),
    [entries],
  );

  const handleOpenEntry = async (entry: ArchiveEntry) => {
    if (entry.isDir || !entry.readText) return;
    try {
      const txt = await entry.readText();
      setPreviewEntry({path: entry.path, text: txt.slice(0, 120_000)});
    } catch {
      setPreviewEntry({
        path: entry.path,
        text: t(
          '[Binair bestand — kan niet als tekst worden getoond]',
          '[Binary file — cannot be displayed as text]',
        ),
      });
    }
  };

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="w-full max-w-5xl h-[80vh] rounded-2xl border border-neutral-800 bg-neutral-950 overflow-hidden flex flex-col"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-neutral-800 bg-black">
        <div className="flex items-center gap-2 min-w-0">
          <Archive className="w-4 h-4 text-neutral-400 shrink-0" />
          <span className="text-xs font-medium text-neutral-200 truncate">{fileName}</span>
          {status === 'ready' && (
            <span className="text-[11px] text-neutral-500 tabular-nums shrink-0">
              {t(
                `${entries.length} items · ${formatFileSize(totalSize)} uitgepakt`,
                `${entries.length} items · ${formatFileSize(totalSize)} extracted`,
              )}
            </span>
          )}
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('Zoek in archief...', 'Search archive...')}
            className="w-full bg-neutral-900 border border-neutral-800 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white placeholder-neutral-500 outline-none"
          />
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col md:flex-row">
        <div className={`flex-1 overflow-auto divide-y divide-neutral-900/80 ${previewEntry ? 'md:border-r md:border-neutral-800' : ''}`}>
          {status === 'loading' ? (
            <div className="h-full flex items-center justify-center text-xs text-neutral-500">
              {t('Archief uitpakken...', 'Extracting archive...')}
            </div>
          ) : status === 'error' ? (
            <div className="h-full flex items-center justify-center p-6 text-center text-xs text-neutral-400">
              {errorMsg}
            </div>
          ) : (
            filtered.slice(0, 1000).map((entry) => (
              <button
                key={entry.path}
                type="button"
                disabled={entry.isDir}
                onClick={() => void handleOpenEntry(entry)}
                className="w-full flex items-center justify-between gap-3 px-4 py-2 text-left text-xs hover:bg-neutral-900/70 disabled:hover:bg-transparent transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {entry.isDir ? (
                    <Folder className="w-4 h-4 text-neutral-500 shrink-0" />
                  ) : (
                    <FileText className="w-4 h-4 text-neutral-400 shrink-0" />
                  )}
                  <span className={`truncate ${entry.isDir ? 'text-neutral-500' : 'text-neutral-200'}`}>
                    {entry.path}
                  </span>
                </div>
                {!entry.isDir && entry.size > 0 && (
                  <span className="text-[11px] text-neutral-500 tabular-nums shrink-0">
                    {formatFileSize(entry.size)}
                  </span>
                )}
              </button>
            ))
          )}
        </div>

        {previewEntry && (
          <div className="md:w-1/2 h-1/2 md:h-full flex flex-col bg-black border-t md:border-t-0 border-neutral-800">
            <div className="flex items-center justify-between px-4 py-2 border-b border-neutral-900">
              <span className="text-[11px] font-medium text-neutral-300 truncate">
                {previewEntry.path}
              </span>
              <button
                type="button"
                onClick={() => setPreviewEntry(null)}
                className="text-[11px] text-neutral-500 hover:text-white"
              >
                {t('Sluiten', 'Close')}
              </button>
            </div>
            <pre className="flex-1 overflow-auto p-4 font-mono text-xs text-neutral-300 whitespace-pre-wrap break-all">
              {previewEntry.text}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
