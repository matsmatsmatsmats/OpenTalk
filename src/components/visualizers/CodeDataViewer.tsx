import {Check, ChevronDown, ChevronRight, Copy, FileCode, Map as MapIcon, Search, WrapText} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {getFileExtension} from '../../utils/fileTypes.ts';
import {useLanguage} from '../../i18n/index.tsx';

interface CodeDataViewerProps {
  url: string;
  fileName: string;
}

const MAX_DISPLAY_CHARS = 350_000;

function isGeoJsonData(val: unknown): val is {type: string; features?: unknown[]; geometry?: unknown; coordinates?: unknown} {
  if (!val || typeof val !== 'object') return false;
  const rec = val as Record<string, unknown>;
  return (
    rec.type === 'FeatureCollection' ||
    rec.type === 'Feature' ||
    rec.type === 'Polygon' ||
    rec.type === 'MultiPolygon' ||
    rec.type === 'LineString' ||
    rec.type === 'MultiLineString' ||
    rec.type === 'Point'
  );
}

function collectCoords(geom: unknown, out: [number, number][]): void {
  if (!geom || typeof geom !== 'object') return;
  const rec = geom as Record<string, unknown>;
  if (rec.type === 'FeatureCollection' && Array.isArray(rec.features)) {
    rec.features.forEach((f) => collectCoords(f, out));
    return;
  }
  if (rec.type === 'Feature') {
    collectCoords(rec.geometry, out);
    return;
  }
  const walk = (arr: unknown) => {
    if (!Array.isArray(arr)) return;
    if (typeof arr[0] === 'number' && typeof arr[1] === 'number') {
      out.push([arr[0], arr[1]]);
      return;
    }
    arr.forEach(walk);
  };
  if (Array.isArray(rec.coordinates)) {
    walk(rec.coordinates);
  }
  if (Array.isArray(rec.geometries)) {
    rec.geometries.forEach((g) => collectCoords(g, out));
  }
}

function GeoJsonMapPreview({data}: {data: unknown}) {
  const {paths, points} = useMemo(() => {
    const coords: [number, number][] = [];
    collectCoords(data, coords);
    if (coords.length === 0) {
      return {paths: [] as string[], points: [] as [number, number][]};
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of coords) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const spanX = maxX - minX || 1;
    const spanY = maxY - minY || 1;
    const scale = Math.min(880 / spanX, 480 / spanY);
    const offsetX = (1000 - spanX * scale) / 2;
    const offsetY = (560 - spanY * scale) / 2;

    const project = ([x, y]: [number, number]): [number, number] => [
      offsetX + (x - minX) * scale,
      560 - (offsetY + (y - minY) * scale),
    ];

    const outPaths: string[] = [];
    const outPoints: [number, number][] = [];

    const visitGeom = (g: unknown) => {
      if (!g || typeof g !== 'object') return;
      const rec = g as Record<string, unknown>;
      if (rec.type === 'FeatureCollection' && Array.isArray(rec.features)) {
        rec.features.forEach(visitGeom);
      } else if (rec.type === 'Feature') {
        visitGeom(rec.geometry);
      } else if (rec.type === 'Point' && Array.isArray(rec.coordinates)) {
        outPoints.push(project([Number(rec.coordinates[0]), Number(rec.coordinates[1])]));
      } else if (rec.type === 'MultiPoint' && Array.isArray(rec.coordinates)) {
        for (const c of rec.coordinates as number[][]) {
          outPoints.push(project([c[0], c[1]]));
        }
      } else if (rec.type === 'LineString' && Array.isArray(rec.coordinates)) {
        const pts = (rec.coordinates as number[][]).map((c) => project([c[0], c[1]]));
        outPaths.push(`M ${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' L ')}`);
      } else if (rec.type === 'Polygon' && Array.isArray(rec.coordinates)) {
        const rings = rec.coordinates as number[][][];
        for (const ring of rings) {
          const pts = ring.map((c) => project([c[0], c[1]]));
          outPaths.push(`M ${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' L ')} Z`);
        }
      } else if (rec.type === 'MultiPolygon' && Array.isArray(rec.coordinates)) {
        for (const poly of rec.coordinates as number[][][][]) {
          for (const ring of poly) {
            const pts = ring.map((c) => project([c[0], c[1]]));
            outPaths.push(`M ${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' L ')} Z`);
          }
        }
      } else if (rec.type === 'MultiLineString' && Array.isArray(rec.coordinates)) {
        for (const line of rec.coordinates as number[][][]) {
          const pts = line.map((c) => project([c[0], c[1]]));
          outPaths.push(`M ${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' L ')}`);
        }
      }
    };

    visitGeom(data);
    return {paths: outPaths, points: outPoints};
  }, [data]);

  return (
    <div className="w-full h-full bg-black flex items-center justify-center p-4">
      <svg viewBox="0 0 1000 560" className="w-full h-full max-h-[68vh]">
        {paths.map((d, idx) => (
          <path
            key={idx}
            d={d}
            fill="rgba(255,255,255,0.08)"
            stroke="#ffffff"
            strokeWidth={1.6}
            strokeLinejoin="round"
          />
        ))}
        {points.map(([x, y], idx) => (
          <circle key={idx} cx={x} cy={y} r={4} fill="#ffffff" />
        ))}
      </svg>
    </div>
  );
}

function JsonTreeNode({name, value, depth = 0}: {name?: string; value: unknown; depth?: number}) {
  const {t} = useLanguage();
  const [expanded, setExpanded] = useState(depth < 2);
  const isObject = value !== null && typeof value === 'object';
  const isArray = Array.isArray(value);

  if (!isObject) {
    let formatted = String(value);
    let colorClass = 'text-neutral-300';
    if (typeof value === 'string') {
      formatted = `"${value}"`;
      colorClass = 'text-neutral-200';
    } else if (typeof value === 'number') {
      colorClass = 'text-white font-medium';
    } else if (typeof value === 'boolean') {
      colorClass = 'text-neutral-400 italic';
    } else if (value === null) {
      formatted = 'null';
      colorClass = 'text-neutral-600 italic';
    }
    return (
      <div className="py-0.5 pl-4 font-mono text-xs flex gap-1.5 break-all">
        {name !== undefined && <span className="text-neutral-500 shrink-0">{name}:</span>}
        <span className={colorClass}>{formatted}</span>
      </div>
    );
  }

  const entries = isArray ? value.map((v, i) => [String(i), v] as const) : Object.entries(value);
  const summary = isArray ? `Array(${entries.length})` : `Object(${entries.length})`;

  return (
    <div className="pl-3 font-mono text-xs">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="flex items-center gap-1 py-0.5 text-left hover:text-white text-neutral-300 transition-colors"
      >
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
        )}
        {name !== undefined && <span className="text-neutral-400">{name}:</span>}
        <span className="text-neutral-500">{summary}</span>
      </button>
      {expanded && (
        <div className="border-l border-neutral-800/80 ml-1.5 pl-1">
          {entries.slice(0, 300).map(([k, v]) => (
            <JsonTreeNode key={k} name={k} value={v} depth={depth + 1} />
          ))}
          {entries.length > 300 && (
            <div className="pl-4 py-1 text-[11px] text-neutral-500">
              ... +{entries.length - 300} {t('meer items', 'more items')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function CodeDataViewer({url, fileName}: CodeDataViewerProps) {
  const {t} = useLanguage();
  const ext = getFileExtension(fileName || url);
  const [content, setContent] = useState('');
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [wrap, setWrap] = useState(false);
  const [search, setSearch] = useState('');
  const [copied, setCopied] = useState(false);
  const [tab, setTab] = useState<'code' | 'tree' | 'map'>('code');

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error('Failed');
        return res.text();
      })
      .then((txt) => {
        if (!cancelled) {
          setContent(txt.slice(0, MAX_DISPLAY_CHARS));
          setStatus('ready');
        }
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  const parsedJson = useMemo(() => {
    if (ext !== '.json' && ext !== '.geojson' && ext !== '.json5') {
      return null;
    }
    try {
      return JSON.parse(content) as unknown;
    } catch {
      return null;
    }
  }, [content, ext]);

  const hasGeoJson = isGeoJsonData(parsedJson);

  useEffect(() => {
    if (hasGeoJson) {
      setTab('map');
    } else if (parsedJson !== null) {
      setTab('tree');
    } else {
      setTab('code');
    }
  }, [hasGeoJson, parsedJson]);

  const lines = useMemo(() => {
    const all = content.split(/\r?\n/);
    const q = search.trim().toLowerCase();
    if (!q) {
      return all.map((line, i) => ({num: i + 1, text: line}));
    }
    return all
      .map((line, i) => ({num: i + 1, text: line}))
      .filter((item) => item.text.toLowerCase().includes(q));
  }, [content, search]);

  const handleCopy = () => {
    void navigator.clipboard.writeText(content).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="w-full max-w-6xl h-[80vh] rounded-2xl border border-neutral-800 bg-neutral-950 overflow-hidden flex flex-col"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-neutral-800 bg-black">
        <div className="flex items-center gap-2 min-w-0">
          <FileCode className="w-4 h-4 text-neutral-400 shrink-0" />
          <span className="text-xs font-medium text-neutral-200 truncate">{fileName}</span>
          {status === 'ready' && (
            <span className="text-[11px] text-neutral-500 tabular-nums shrink-0">
              {t(`${lines.length} regels`, `${lines.length} lines`)}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {hasGeoJson && (
            <button
              type="button"
              onClick={() => setTab('map')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs transition-colors ${
                tab === 'map' ? 'bg-white text-black font-medium' : 'text-neutral-400 hover:text-white'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span>{t('Kaart', 'Map')}</span>
            </button>
          )}
          {parsedJson !== null && (
            <button
              type="button"
              onClick={() => setTab('tree')}
              className={`px-2.5 py-1 rounded-lg text-xs transition-colors ${
                tab === 'tree' ? 'bg-white text-black font-medium' : 'text-neutral-400 hover:text-white'
              }`}
            >
              {t('Boomstructuur', 'Tree view')}
            </button>
          )}
          {parsedJson !== null && (
            <button
              type="button"
              onClick={() => setTab('code')}
              className={`px-2.5 py-1 rounded-lg text-xs transition-colors ${
                tab === 'code' ? 'bg-white text-black font-medium' : 'text-neutral-400 hover:text-white'
              }`}
            >
              {t('Broncode', 'Source')}
            </button>
          )}

          {tab === 'code' && (
            <>
              <div className="relative">
                <Search className="w-3 h-3 text-neutral-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t('Zoeken...', 'Search...')}
                  className="w-36 bg-neutral-900 border border-neutral-800 rounded-lg pl-7 pr-2 py-1 text-xs text-white placeholder-neutral-500 outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => setWrap((w) => !w)}
                title={t('Regelomloop', 'Word wrap')}
                className={`p-1.5 rounded-lg transition-colors ${
                  wrap ? 'bg-white text-black' : 'bg-neutral-900 text-neutral-400 hover:text-white'
                }`}
              >
                <WrapText className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-xs text-neutral-200 transition-colors"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? t('Gekopieerd', 'Copied') : t('Kopieer', 'Copy')}</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto bg-neutral-950">
        {status === 'loading' ? (
          <div className="h-full flex items-center justify-center text-xs text-neutral-500">
            {t('Bestand laden...', 'Loading file...')}
          </div>
        ) : status === 'error' ? (
          <div className="h-full flex items-center justify-center text-xs text-neutral-400">
            {t('Kon tekstbestand niet laden.', 'Could not load text file.')}
          </div>
        ) : tab === 'map' && parsedJson !== null ? (
          <GeoJsonMapPreview data={parsedJson} />
        ) : tab === 'tree' && parsedJson !== null ? (
          <div className="p-4">
            <JsonTreeNode value={parsedJson} />
          </div>
        ) : (
          <div className="py-3 font-mono text-xs leading-5">
            {lines.slice(0, 4000).map((line) => (
              <div key={line.num} className="flex hover:bg-neutral-900/60 px-4">
                <span className="w-12 pr-4 text-right text-neutral-600 select-none shrink-0 tabular-nums">
                  {line.num}
                </span>
                <span
                  className={`text-neutral-200 ${
                    wrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'
                  }`}
                >
                  {line.text || ' '}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
