import {Binary, Code2, Eye, SlidersHorizontal} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import * as THREE from 'three';
import {EXRLoader} from 'three/examples/jsm/loaders/EXRLoader.js';
import {RGBELoader} from 'three/examples/jsm/loaders/RGBELoader.js';
import {TGALoader} from 'three/examples/jsm/loaders/TGALoader.js';
import {TIFFLoader} from 'three/examples/jsm/loaders/TIFFLoader.js';
import {formatFileSize, getFileExtension} from '../../utils/fileTypes.ts';
import {tr, useLanguage} from '../../i18n/index.tsx';

export function SvgViewer({url, fileName}: {url: string; fileName: string}) {
  const {t} = useLanguage();
  const [mode, setMode] = useState<'preview' | 'code'>('preview');
  const [xmlSource, setXmlSource] = useState('');

  useEffect(() => {
    if (mode !== 'code' || xmlSource) return;
    fetch(url)
      .then((r) => r.text())
      .then((t) => setXmlSource(t.slice(0, 200_000)))
      .catch(() => setXmlSource(tr('Kon SVG-broncode niet laden.', 'Could not load SVG source code.')));
  }, [mode, url, xmlSource]);

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="w-full max-w-5xl h-[80vh] rounded-2xl border border-neutral-800 bg-neutral-950 overflow-hidden flex flex-col"
    >
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-neutral-800 bg-black">
        <span className="text-xs font-medium text-neutral-300 truncate">{fileName}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setMode('preview')}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs ${
              mode === 'preview' ? 'bg-white text-black font-medium' : 'text-neutral-400 hover:text-white'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Vector</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('code')}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs ${
              mode === 'code' ? 'bg-white text-black font-medium' : 'text-neutral-400 hover:text-white'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>SVG Code</span>
          </button>
        </div>
      </div>

      {mode === 'preview' ? (
        <div className="flex-1 min-h-0 flex items-center justify-center p-8 bg-neutral-900/40">
          <img src={url} alt={fileName} className="w-full h-full object-contain select-none" />
        </div>
      ) : (
        <pre className="flex-1 overflow-auto p-5 font-mono text-xs text-neutral-300 whitespace-pre-wrap break-all">
          {xmlSource || t('Laden...', 'Loading...')}
        </pre>
      )}
    </div>
  );
}

export function SpecialRasterViewer({url, fileName}: {url: string; fileName: string}) {
  const {t} = useLanguage();
  const ext = getFileExtension(fileName || url);
  const mountRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const renderSceneRef = useRef<() => void>(() => {});
  const [exposure, setExposure] = useState(1.0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    if (rendererRef.current) {
      rendererRef.current.toneMappingExposure = exposure;
      renderSceneRef.current();
    }
  }, [exposure]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    let disposed = false;

    const w = Math.max(container.clientWidth, 300);
    const h = Math.max(container.clientHeight, 300);
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 1;

    const renderer = new THREE.WebGLRenderer({antialias: true});
    renderer.setSize(w, h);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = exposure;
    rendererRef.current = renderer;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const draw = () => {
      if (!disposed) {
        renderer.render(scene, camera);
      }
    };
    renderSceneRef.current = draw;

    const loadTex = async (): Promise<THREE.Texture> => {
      if (ext === '.hdr') return new RGBELoader().loadAsync(url);
      if (ext === '.exr') return new EXRLoader().loadAsync(url);
      if (ext === '.tga') return new TGALoader().loadAsync(url);
      return new TIFFLoader().loadAsync(url);
    };

    let mesh: THREE.Mesh | null = null;
    let loadedTex: THREE.Texture | null = null;

    loadTex()
      .then((tex) => {
        if (disposed) {
          tex.dispose();
          return;
        }
        loadedTex = tex;
        const img = tex.image as {width?: number; height?: number} | undefined;
        const imgAspect = img?.width && img?.height ? img.width / img.height : 1;
        const viewAspect = w / h;
        let sx = 2;
        let sy = 2;
        if (imgAspect > viewAspect) {
          sy = (2 * viewAspect) / imgAspect;
        } else {
          sx = (2 * imgAspect) / viewAspect;
        }
        const geo = new THREE.PlaneGeometry(sx, sy);
        const mat = new THREE.MeshBasicMaterial({map: tex});
        mesh = new THREE.Mesh(geo, mat);
        scene.add(mesh);
        setStatus('ready');
        draw();
      })
      .catch(() => {
        if (!disposed) setStatus('error');
      });

    return () => {
      disposed = true;
      loadedTex?.dispose();
      mesh?.geometry.dispose();
      if (mesh) (mesh.material as THREE.Material).dispose();
      renderer.dispose();
    };
  }, [url, ext]);

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="relative w-full max-w-5xl h-[78vh] rounded-2xl border border-neutral-800 bg-neutral-950 overflow-hidden flex flex-col"
    >
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-neutral-800 bg-black">
        <span className="text-xs font-medium text-neutral-300 truncate">{fileName}</span>
        {(ext === '.hdr' || ext === '.exr') && (
          <div className="flex items-center gap-2 text-xs text-neutral-400">
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{t(`Belichting ${exposure.toFixed(1)}`, `Exposure ${exposure.toFixed(1)}`)}</span>
            <input
              type="range"
              min={0.2}
              max={4.0}
              step={0.1}
              value={exposure}
              onChange={(e) => setExposure(Number(e.target.value))}
              className="w-24 accent-white"
            />
          </div>
        )}
      </div>
      <div ref={mountRef} className="flex-1 w-full h-full" />
      {status === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-neutral-500 pointer-events-none">
          {t('Afbeelding decoderen...', 'Decoding image...')}
        </div>
      )}
      {status === 'error' && (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-neutral-400">
          {t(
            'Kon dit speciale afbeeldingsformaat niet weergeven.',
            'Could not render this special image format.',
          )}
        </div>
      )}
    </div>
  );
}

function detectMagicSignature(bytes: Uint8Array): string {
  if (bytes.length < 4) return tr('Te klein voor signatuur', 'Too small for signature');
  const hex4 = Array.from(bytes.subarray(0, 4))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const ascii16 = String.fromCharCode(...bytes.subarray(0, 16));

  if (ascii16.startsWith('SQLite format 3')) return 'SQLite 3 Database';
  if (hex4 === '7f454c46') return 'ELF Executable / Shared Library';
  if (bytes[0] === 0x4d && bytes[1] === 0x5a) return 'Windows PE / EXE / DLL';
  if (hex4 === '0061736d') return 'WebAssembly Binary (.wasm)';
  if (hex4 === '504b0304') return tr('ZIP / Office / JAR / APK Archief', 'ZIP / Office / JAR / APK Archive');
  if (hex4 === '25504446') return 'PDF Document';
  if (hex4 === '89504e47') return tr('PNG Afbeelding', 'PNG Image');
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return tr('JPEG Afbeelding', 'JPEG Image');
  if (ascii16.startsWith('BLENDER')) return 'Blender 3D Project (.blend)';
  if (ascii16.startsWith('8BPS')) return 'Adobe Photoshop Document (.psd)';
  if (hex4 === '377abcaf') return tr('7-Zip Archief', '7-Zip Archive');
  if (hex4 === '52617221') return tr('RAR Archief', 'RAR Archive');
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return tr('GZIP Gecomprimeerd Bestand', 'GZIP Compressed File');
  if (hex4 === 'cafebabe') return 'Java Class / Mach-O Universal Binary';
  if (hex4 === 'feedface' || hex4 === 'feedfacf' || hex4 === 'cefaedfe' || hex4 === 'cffaedfe') {
    return 'macOS Mach-O Binary';
  }
  return tr('Binair gegevensbestand', 'Binary data file');
}

export function BinaryHexViewer({url, fileName, fileSize}: {url: string; fileName: string; fileSize: number}) {
  const {t} = useLanguage();
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [page, setPage] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  const BYTES_PER_PAGE = 4096;

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setPage(0);
    // Inspect first 512 KB smoothly for instant hex/entropy visualization
    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error('Failed');
        return res.arrayBuffer();
      })
      .then((buf) => {
        if (!cancelled) {
          setBytes(new Uint8Array(buf.slice(0, 512 * 1024)));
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

  const analysis = useMemo(() => {
    if (!bytes || bytes.length === 0) {
      return {signature: '-', entropy: 0, histogram: [] as number[]};
    }
    const counts = new Uint32Array(256);
    for (let i = 0; i < bytes.length; i++) {
      counts[bytes[i]] += 1;
    }
    let entropy = 0;
    for (let i = 0; i < 256; i++) {
      if (counts[i] > 0) {
        const p = counts[i] / bytes.length;
        entropy -= p * Math.log2(p);
      }
    }
    // Group 256 bytes into 64 bars for compact histogram
    const buckets: number[] = [];
    let maxBucket = 1;
    for (let i = 0; i < 256; i += 4) {
      const sum = counts[i] + counts[i + 1] + counts[i + 2] + counts[i + 3];
      buckets.push(sum);
      if (sum > maxBucket) maxBucket = sum;
    }
    return {
      signature: detectMagicSignature(bytes),
      entropy,
      histogram: buckets.map((b) => b / maxBucket),
    };
  }, [bytes]);

  const totalPages = bytes ? Math.max(1, Math.ceil(bytes.length / BYTES_PER_PAGE)) : 1;
  const pageStart = page * BYTES_PER_PAGE;
  const slice = bytes ? bytes.subarray(pageStart, pageStart + BYTES_PER_PAGE) : new Uint8Array();
  const rows: {offset: string; hex: string; ascii: string}[] = [];

  for (let i = 0; i < slice.length; i += 16) {
    const chunk = slice.subarray(i, i + 16);
    const offset = `0x${(pageStart + i).toString(16).padStart(8, '0')}`;
    const hexParts: string[] = [];
    let ascii = '';
    for (let j = 0; j < 16; j++) {
      if (j < chunk.length) {
        const b = chunk[j];
        hexParts.push(b.toString(16).padStart(2, '0'));
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
      } else {
        hexParts.push('  ');
        ascii += ' ';
      }
    }
    rows.push({
      offset,
      hex: `${hexParts.slice(0, 8).join(' ')}  ${hexParts.slice(8).join(' ')}`,
      ascii,
    });
  }

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="w-full max-w-5xl h-[80vh] rounded-2xl border border-neutral-800 bg-neutral-950 overflow-hidden flex flex-col"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-neutral-800 bg-black">
        <div className="flex items-center gap-2 min-w-0">
          <Binary className="w-4 h-4 text-neutral-400 shrink-0" />
          <span className="text-xs font-medium text-neutral-200 truncate">{fileName}</span>
          <span className="text-[11px] text-neutral-500 tabular-nums">
            {formatFileSize(fileSize)}
          </span>
        </div>
        {status === 'ready' && (
          <div className="flex items-center gap-3 text-[11px] text-neutral-400">
            <span>{analysis.signature}</span>
            <span className="tabular-nums">
              {t('Entropie', 'Entropy')}: {analysis.entropy.toFixed(2)} bits/byte
            </span>
          </div>
        )}
      </div>

      {status === 'ready' && analysis.histogram.length > 0 && (
        <div className="px-4 py-2.5 border-b border-neutral-900 bg-black/70 flex items-end gap-[2px] h-14">
          {analysis.histogram.map((norm, idx) => (
            <div
              key={idx}
              className="flex-1 bg-white/40 rounded-t-xs"
              style={{height: `${Math.max(8, Math.round(norm * 100))}%`}}
            />
          ))}
        </div>
      )}

      <div className="flex-1 overflow-auto font-mono text-[11px] sm:text-xs p-4 space-y-0.5">
        {status === 'loading' ? (
          <div className="h-full flex items-center justify-center text-neutral-500 font-sans">
            {t('Binaire gegevens analyseren...', 'Analyzing binary data...')}
          </div>
        ) : status === 'error' ? (
          <div className="h-full flex items-center justify-center text-neutral-400 font-sans">
            {t('Kon bestand niet analyseren.', 'Could not analyze file.')}
          </div>
        ) : (
          rows.map((r) => (
            <div key={r.offset} className="flex gap-4 hover:bg-neutral-900/60 px-2 py-0.5 rounded">
              <span className="text-neutral-600 select-none shrink-0">{r.offset}</span>
              <span className="text-neutral-300 whitespace-pre shrink-0">{r.hex}</span>
              <span className="text-neutral-500 whitespace-pre hidden sm:inline">{r.ascii}</span>
            </div>
          ))
        )}
      </div>

      {status === 'ready' && totalPages > 1 && (
        <div className="flex items-center justify-between px-4 py-2 border-t border-neutral-900 bg-black text-xs text-neutral-400">
          <button
            type="button"
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="px-3 py-1 rounded-lg bg-neutral-900 hover:text-white disabled:opacity-35"
          >
            {t('Vorige 4 KB', 'Previous 4 KB')}
          </button>
          <span className="tabular-nums">
            {t(`Pagina ${page + 1} / ${totalPages}`, `Page ${page + 1} / ${totalPages}`)}
          </span>
          <button
            type="button"
            disabled={page >= totalPages - 1}
            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            className="px-3 py-1 rounded-lg bg-neutral-900 hover:text-white disabled:opacity-35"
          >
            {t('Volgende 4 KB', 'Next 4 KB')}
          </button>
        </div>
      )}
    </div>
  );
}
