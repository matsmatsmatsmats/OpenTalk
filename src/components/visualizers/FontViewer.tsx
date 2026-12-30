import {Type} from 'lucide-react';
import {useEffect, useId, useState} from 'react';
import {tr, useLanguage} from '../../i18n/index.tsx';

interface FontViewerProps {
  url: string;
  fileName: string;
}

const SAMPLE_GLYPHS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%&*()-_=+[]{}.,:;?/';

export function FontViewer({url, fileName}: FontViewerProps) {
  const {t} = useLanguage();
  const uniqueId = useId().replace(/:/g, '');
  const familyName = `TalkPreviewFont_${uniqueId}`;
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sampleText, setSampleText] = useState(() =>
    tr(
      'Opentalk — De snelle bruine vos springt over de luie hond.',
      'Opentalk — The quick brown fox jumps over the lazy dog.',
    ),
  );
  const [fontSize, setFontSize] = useState(36);

  useEffect(() => {
    let cancelled = false;
    let addedFace: FontFace | null = null;
    setLoaded(false);
    setError(null);

    const font = new FontFace(familyName, `url(${url})`);
    font
      .load()
      .then((loadedFace) => {
        if (cancelled) return;
        document.fonts.add(loadedFace);
        addedFace = loadedFace;
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled) {
          setError(tr('Kon het lettertypebestand niet laden.', 'Could not load the font file.'));
        }
      });

    return () => {
      cancelled = true;
      if (addedFace) {
        document.fonts.delete(addedFace);
      }
    };
  }, [url, familyName]);

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="w-full max-w-4xl h-[78vh] rounded-2xl border border-neutral-800 bg-neutral-950 overflow-hidden flex flex-col"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-neutral-800 bg-black">
        <div className="flex items-center gap-2 min-w-0">
          <Type className="w-4 h-4 text-neutral-400 shrink-0" />
          <span className="text-xs font-medium text-neutral-200 truncate">{fileName}</span>
        </div>
        <div className="flex items-center gap-2 text-xs text-neutral-400">
          <span className="tabular-nums">{fontSize}px</span>
          <input
            type="range"
            min={16}
            max={84}
            value={fontSize}
            onChange={(e) => setFontSize(Number(e.target.value))}
            className="w-28 accent-white"
          />
        </div>
      </div>

      <div className="flex-1 overflow-auto p-6 sm:p-8 space-y-6">
        {error ? (
          <div className="h-full flex items-center justify-center text-xs text-neutral-400">{error}</div>
        ) : !loaded ? (
          <div className="h-full flex items-center justify-center text-xs text-neutral-500">
            {t('Lettertype laden...', 'Loading font...')}
          </div>
        ) : (
          <>
            <textarea
              value={sampleText}
              onChange={(e) => setSampleText(e.target.value)}
              rows={2}
              style={{fontFamily: `"${familyName}", sans-serif`, fontSize: `${fontSize}px`}}
              className="w-full resize-none bg-black border border-neutral-800 rounded-2xl p-5 text-white leading-snug outline-none focus:border-neutral-600"
            />

            <div className="space-y-3 border-t border-neutral-900 pt-5">
              {[14, 18, 24, 32, 44].map((sz) => (
                <div key={sz} className="flex items-baseline gap-4">
                  <span className="w-10 text-[11px] text-neutral-600 tabular-nums shrink-0">{sz}px</span>
                  <p
                    style={{fontFamily: `"${familyName}", sans-serif`, fontSize: `${sz}px`}}
                    className="text-neutral-200 truncate"
                  >
                    {sampleText}
                  </p>
                </div>
              ))}
            </div>

            <div className="border-t border-neutral-900 pt-5">
              <p className="text-[11px] uppercase tracking-wider text-neutral-500 mb-3">
                {t('Tekenset', 'Character set')}
              </p>
              <div
                style={{fontFamily: `"${familyName}", sans-serif`}}
                className="text-2xl text-neutral-200 tracking-wider leading-relaxed break-all"
              >
                {SAMPLE_GLYPHS}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
