import {ChevronLeft, ChevronRight, Code2, Eye, FileText, Mail, Calendar, User} from 'lucide-react';
import DOMPurify from 'dompurify';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import {marked} from 'marked';
import {useEffect, useState} from 'react';
import {getFileExtension} from '../../utils/fileTypes.ts';
import {tr, useLanguage} from '../../i18n/index.tsx';

interface DocumentViewerProps {
  url: string;
  fileName: string;
}

interface SlideItem {
  title: string;
  lines: string[];
  notes?: string;
}

interface EpubChapter {
  title: string;
  html: string;
}

function stripRtf(rtf: string): string {
  // Remove header/font/color/stylesheet destinations and extract readable text
  const withoutGroups = rtf
    .replace(/\{\\fonttbl[\s\S]*?\}/g, '')
    .replace(/\{\\colortbl[\s\S]*?\}/g, '')
    .replace(/\{\\stylesheet[\s\S]*?\}/g, '')
    .replace(/\{\\info[\s\S]*?\}/g, '');

  return withoutGroups
    .replace(/\\par\b|\\line\b/g, '\n')
    .replace(/\\tab\b/g, '\t')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    )
    .replace(/\\u(-?\d+)\??/g, (_, code: string) => {
      const n = Number(code);
      return String.fromCharCode(n < 0 ? n + 65536 : n);
    })
    .replace(/\\[a-zA-Z]+-?\d*\s?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractXmlTextNodes(xmlString: string, tagName: string): string[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'application/xml');
  const results: string[] = [];
  const paragraphs = Array.from(doc.getElementsByTagName('*')).filter((el) =>
    el.localName === tagName || el.tagName.endsWith(`:${tagName}`),
  );
  for (const p of paragraphs) {
    const txt = (p.textContent || '').replace(/\s+/g, ' ').trim();
    if (txt) {
      results.push(txt);
    }
  }
  return results;
}

function parsePptxSlidesFromZip(zip: JSZip): Promise<SlideItem[]> {
  const slideEntries = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const numA = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      const numB = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      return numA - numB;
    });

  return Promise.all(
    slideEntries.map(async (slidePath, idx) => {
      const xml = await zip.files[slidePath].async('string');
      const lines = extractXmlTextNodes(xml, 'p');
      const num = slidePath.match(/slide(\d+)\.xml/i)?.[1] || String(idx + 1);
      const notesPath = `ppt/notesSlides/notesSlide${num}.xml`;
      let notes = '';
      if (zip.files[notesPath]) {
        const notesXml = await zip.files[notesPath].async('string');
        notes = extractXmlTextNodes(notesXml, 'p').join('\n');
      }
      return {
        title: lines[0] || tr(`Dia ${idx + 1}`, `Slide ${idx + 1}`),
        lines: lines.slice(lines[0] ? 1 : 0),
        notes: notes || undefined,
      };
    }),
  );
}

async function parseOdpSlidesFromZip(zip: JSZip): Promise<SlideItem[]> {
  const contentFile = zip.file('content.xml');
  if (!contentFile) {
    return [];
  }
  const xml = await contentFile.async('string');
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, 'application/xml');
  const pages = Array.from(doc.getElementsByTagName('*')).filter(
    (el) => el.localName === 'page',
  );
  return pages.map((page, idx) => {
    const pNodes = Array.from(page.getElementsByTagName('*')).filter(
      (el) => el.localName === 'p' || el.localName === 'h',
    );
    const lines = pNodes
      .map((n) => (n.textContent || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    return {
      title: lines[0] || tr(`Dia ${idx + 1}`, `Slide ${idx + 1}`),
      lines: lines.slice(lines[0] ? 1 : 0),
    };
  });
}

async function parseEpubChapters(zip: JSZip): Promise<EpubChapter[]> {
  const containerXml = await zip.file('META-INF/container.xml')?.async('string');
  if (!containerXml) {
    throw new Error(tr('Geen geldig EPUB-bestand.', 'Not a valid EPUB file.'));
  }
  const parser = new DOMParser();
  const containerDoc = parser.parseFromString(containerXml, 'application/xml');
  const rootfileEl = Array.from(containerDoc.getElementsByTagName('*')).find(
    (el) => el.localName === 'rootfile',
  );
  const opfPath = rootfileEl?.getAttribute('full-path');
  if (!opfPath || !zip.file(opfPath)) {
    throw new Error(tr('EPUB inhoudsopgave niet gevonden.', 'EPUB table of contents not found.'));
  }
  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const opfXml = await zip.file(opfPath)!.async('string');
  const opfDoc = parser.parseFromString(opfXml, 'application/xml');

  const manifestMap = new Map<string, string>();
  for (const item of Array.from(opfDoc.getElementsByTagName('*'))) {
    if (item.localName === 'item') {
      const id = item.getAttribute('id');
      const href = item.getAttribute('href');
      if (id && href) {
        manifestMap.set(id, href);
      }
    }
  }

  const spineIds = Array.from(opfDoc.getElementsByTagName('*'))
    .filter((el) => el.localName === 'itemref')
    .map((el) => el.getAttribute('idref'))
    .filter((id): id is string => Boolean(id));

  const chapters: EpubChapter[] = [];
  for (let i = 0; i < spineIds.length && i < 80; i++) {
    const href = manifestMap.get(spineIds[i]);
    if (!href) continue;
    const decodedHref = decodeURIComponent(href.split('#')[0]);
    const fullPath = `${opfDir}${decodedHref}`;
    const entry = zip.file(fullPath) || zip.file(decodedHref);
    if (!entry) continue;
    const rawHtml = await entry.async('string');
    const htmlDoc = parser.parseFromString(rawHtml, 'text/html');
    const heading =
      htmlDoc.querySelector('h1, h2, h3, title')?.textContent?.trim() ||
      tr(`Hoofdstuk ${chapters.length + 1}`, `Chapter ${chapters.length + 1}`);
    const bodyHtml = htmlDoc.body?.innerHTML || rawHtml;
    chapters.push({
      title: heading,
      html: DOMPurify.sanitize(bodyHtml),
    });
  }

  return chapters;
}

export function DocumentViewer({url, fileName}: DocumentViewerProps) {
  const ext = getFileExtension(fileName || url);

  if (ext === '.pdf') {
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-6xl h-[82vh] rounded-2xl border border-neutral-800 bg-neutral-950 overflow-hidden flex flex-col"
      >
        <iframe src={url} title={fileName} className="w-full h-full bg-white border-0" />
      </div>
    );
  }

  return <RichDocumentViewer url={url} fileName={fileName} ext={ext} />;
}

function RichDocumentViewer({
  url,
  fileName,
  ext,
}: {
  url: string;
  fileName: string;
  ext: string;
}) {
  const {t} = useLanguage();
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState('');
  const [sanitizedHtml, setSanitizedHtml] = useState('');
  const [rawText, setRawText] = useState('');
  const [viewMode, setViewMode] = useState<'preview' | 'raw'>('preview');
  const [slides, setSlides] = useState<SlideItem[]>([]);
  const [slideIdx, setSlideIdx] = useState(0);
  const [chapters, setChapters] = useState<EpubChapter[]>([]);
  const [chapterIdx, setChapterIdx] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setErrorMsg('');
    setSanitizedHtml('');
    setRawText('');
    setSlides([]);
    setSlideIdx(0);
    setChapters([]);
    setChapterIdx(0);
    setViewMode('preview');

    const load = async () => {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(tr('Kon document niet laden.', 'Could not load document.'));
      }

      if (ext === '.docx') {
        const buf = await res.arrayBuffer();
        const result = await mammoth.convertToHtml({arrayBuffer: buf});
        if (!cancelled) {
          setSanitizedHtml(DOMPurify.sanitize(result.value));
          setStatus('ready');
        }
        return;
      }

      if (ext === '.odt') {
        const buf = await res.arrayBuffer();
        const zip = await JSZip.loadAsync(buf);
        const xml = await zip.file('content.xml')?.async('string');
        if (!xml) {
          throw new Error(tr('Geen inhoud gevonden in ODT-bestand.', 'No content found in ODT file.'));
        }
        const paragraphs = extractXmlTextNodes(xml, 'p');
        const headings = extractXmlTextNodes(xml, 'h');
        const combined = [...headings, ...paragraphs].join('\n\n');
        if (!cancelled) {
          setRawText(
            combined || tr('Document bevat geen leesbare tekst.', 'Document contains no readable text.'),
          );
          setStatus('ready');
        }
        return;
      }

      if (ext === '.pptx' || ext === '.odp') {
        const buf = await res.arrayBuffer();
        const zip = await JSZip.loadAsync(buf);
        const parsedSlides =
          ext === '.pptx' ? await parsePptxSlidesFromZip(zip) : await parseOdpSlidesFromZip(zip);
        if (!cancelled) {
          if (parsedSlides.length === 0) {
            throw new Error(
              tr('Geen dia’s gevonden in deze presentatie.', 'No slides found in this presentation.'),
            );
          }
          setSlides(parsedSlides);
          setStatus('ready');
        }
        return;
      }

      if (ext === '.epub') {
        const buf = await res.arrayBuffer();
        const zip = await JSZip.loadAsync(buf);
        const parsedChapters = await parseEpubChapters(zip);
        if (!cancelled) {
          if (parsedChapters.length === 0) {
            throw new Error(tr('Geen hoofdstukken gevonden in EPUB.', 'No chapters found in EPUB.'));
          }
          setChapters(parsedChapters);
          setStatus('ready');
        }
        return;
      }

      const txt = await res.text();
      if (cancelled) return;

      if (ext === '.md' || ext === '.markdown' || ext === '.mdx') {
        const rendered = await marked.parse(txt);
        if (!cancelled) {
          setRawText(txt);
          setSanitizedHtml(DOMPurify.sanitize(rendered));
          setStatus('ready');
        }
        return;
      }

      if (ext === '.rtf') {
        setRawText(stripRtf(txt));
        setStatus('ready');
        return;
      }

      setRawText(txt);
      setStatus('ready');
    };

    load().catch((err) => {
      if (!cancelled) {
        setErrorMsg(
          err instanceof Error ? err.message : tr('Kon document niet openen.', 'Could not open document.'),
        );
        setStatus('error');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [url, ext]);

  // Slide deck UI (.pptx / .odp)
  if (status === 'ready' && slides.length > 0) {
    const activeSlide = slides[slideIdx] ?? slides[0];
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl h-[80vh] rounded-2xl border border-neutral-800 bg-neutral-950 overflow-hidden flex flex-col"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-800 bg-black">
          <span className="text-xs font-medium text-neutral-300 truncate">{fileName}</span>
          <span className="text-xs text-neutral-400 tabular-nums">
            {t(`Dia ${slideIdx + 1} / ${slides.length}`, `Slide ${slideIdx + 1} / ${slides.length}`)}
          </span>
        </div>

        <div className="flex-1 overflow-auto p-6 sm:p-10 flex items-center justify-center bg-black">
          <div className="w-full max-w-3xl min-h-[340px] rounded-2xl border border-neutral-800 bg-neutral-950 p-8 sm:p-12 flex flex-col justify-center">
            <h3 className="text-xl sm:text-2xl font-bold text-white mb-5">{activeSlide.title}</h3>
            {activeSlide.lines.length > 0 ? (
              <ul className="space-y-2.5 text-sm sm:text-base text-neutral-300">
                {activeSlide.lines.map((line, i) => (
                  <li key={i} className="leading-relaxed">
                    {line}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-neutral-500 italic">
                {t('Geen extra tekst op deze dia.', 'No additional text on this slide.')}
              </p>
            )}
            {activeSlide.notes && (
              <div className="mt-8 pt-4 border-t border-neutral-800/80 text-xs text-neutral-500">
                <span className="font-semibold text-neutral-400">{t('Notities: ', 'Notes: ')}</span>
                {activeSlide.notes}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between px-4 py-3 border-t border-neutral-800 bg-black">
          <button
            type="button"
            disabled={slideIdx === 0}
            onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 disabled:opacity-35 text-xs text-white transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>{t('Vorige', 'Previous')}</span>
          </button>
          <div className="flex items-center gap-1 overflow-x-auto max-w-[55%] px-2">
            {slides.map((_, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setSlideIdx(i)}
                className={`w-7 h-7 rounded-lg text-xs tabular-nums shrink-0 transition-colors ${
                  i === slideIdx
                    ? 'bg-white text-black font-semibold'
                    : 'text-neutral-500 hover:text-white hover:bg-neutral-900'
                }`}
              >
                {i + 1}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={slideIdx >= slides.length - 1}
            onClick={() => setSlideIdx((i) => Math.min(slides.length - 1, i + 1))}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 disabled:opacity-35 text-xs text-white transition-colors"
          >
            <span>{t('Volgende', 'Next')}</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  // EPUB reader
  if (status === 'ready' && chapters.length > 0) {
    const activeChapter = chapters[chapterIdx] ?? chapters[0];
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl h-[80vh] rounded-2xl border border-neutral-800 bg-neutral-950 overflow-hidden flex flex-col"
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-neutral-800 bg-black">
          <span className="text-xs font-medium text-neutral-300 truncate">{fileName}</span>
          <select
            value={chapterIdx}
            onChange={(e) => setChapterIdx(Number(e.target.value))}
            aria-label={t('Hoofdstuk kiezen', 'Choose chapter')}
            className="max-w-[220px] bg-neutral-900 border border-neutral-800 rounded-lg px-2.5 py-1 text-xs text-white outline-none"
          >
            {chapters.map((ch, idx) => (
              <option key={idx} value={idx}>
                {idx + 1}. {ch.title}
              </option>
            ))}
          </select>
        </div>

        <div className="flex-1 overflow-auto p-6 sm:p-10">
          <div
            className="max-w-3xl mx-auto text-neutral-200 text-sm sm:text-base leading-relaxed space-y-4 [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:text-white [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-white [&_h3]:text-lg [&_h3]:font-semibold [&_a]:underline [&_p]:leading-relaxed [&_img]:max-w-full [&_img]:rounded-xl"
            dangerouslySetInnerHTML={{__html: activeChapter.html}}
          />
        </div>

        <div className="flex items-center justify-between px-4 py-2.5 border-t border-neutral-800 bg-black text-xs">
          <button
            type="button"
            disabled={chapterIdx === 0}
            onClick={() => setChapterIdx((i) => Math.max(0, i - 1))}
            className="px-3 py-1.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 disabled:opacity-35 text-white"
          >
            {t('Vorig hoofdstuk', 'Previous chapter')}
          </button>
          <span className="text-neutral-500 tabular-nums">
            {chapterIdx + 1} / {chapters.length}
          </span>
          <button
            type="button"
            disabled={chapterIdx >= chapters.length - 1}
            onClick={() => setChapterIdx((i) => Math.min(chapters.length - 1, i + 1))}
            className="px-3 py-1.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 disabled:opacity-35 text-white"
          >
            {t('Volgend hoofdstuk', 'Next chapter')}
          </button>
        </div>
      </div>
    );
  }

  // EML / ICS / VCF structured cards
  if (status === 'ready' && (ext === '.eml' || ext === '.ics' || ext === '.vcf')) {
    const lines = rawText.split(/\r?\n/);
    const Icon = ext === '.eml' ? Mail : ext === '.ics' ? Calendar : User;
    const title =
      ext === '.eml'
        ? t('E-mailbericht', 'Email message')
        : ext === '.ics'
          ? t('Agenda-uitnodiging', 'Calendar invite')
          : t('Contactkaart (vCard)', 'Contact card (vCard)');

    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl h-[78vh] rounded-2xl border border-neutral-800 bg-neutral-950 overflow-hidden flex flex-col"
      >
        <div className="flex items-center gap-2.5 px-5 py-3.5 border-b border-neutral-800 bg-black">
          <Icon className="w-4 h-4 text-neutral-300" />
          <span className="text-xs font-semibold text-white">{title}</span>
          <span className="text-xs text-neutral-500 truncate">· {fileName}</span>
        </div>
        <div className="flex-1 overflow-auto p-6 space-y-2 text-xs sm:text-sm font-mono text-neutral-300">
          {lines.map((line, i) => {
            const sep = line.indexOf(':');
            if (sep > 0 && sep < 36) {
              return (
                <div key={i} className="flex gap-3 py-1 border-b border-neutral-900/70">
                  <span className="text-neutral-500 font-semibold shrink-0 w-36 truncate">
                    {line.slice(0, sep)}
                  </span>
                  <span className="text-neutral-200 break-all">{line.slice(sep + 1)}</span>
                </div>
              );
            }
            return (
              <p key={i} className="whitespace-pre-wrap text-neutral-300 leading-relaxed">
                {line}
              </p>
            );
          })}
        </div>
      </div>
    );
  }

  // HTML sandbox preview vs raw
  if (status === 'ready' && (ext === '.html' || ext === '.htm' || ext === '.xhtml')) {
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-6xl h-[80vh] rounded-2xl border border-neutral-800 bg-neutral-950 overflow-hidden flex flex-col"
      >
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-neutral-800 bg-black">
          <span className="text-xs font-medium text-neutral-300 truncate">{fileName}</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs transition-colors ${
                viewMode === 'preview' ? 'bg-white text-black font-medium' : 'text-neutral-400 hover:text-white'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>{t('Weergave', 'Preview')}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('raw')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs transition-colors ${
                viewMode === 'raw' ? 'bg-white text-black font-medium' : 'text-neutral-400 hover:text-white'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>{t('Broncode', 'Source')}</span>
            </button>
          </div>
        </div>
        {viewMode === 'preview' ? (
          <iframe
            sandbox=""
            srcDoc={rawText}
            title={fileName}
            className="flex-1 w-full bg-white border-0"
          />
        ) : (
          <pre className="flex-1 overflow-auto p-5 text-xs font-mono text-neutral-300 whitespace-pre-wrap break-words">
            {rawText}
          </pre>
        )}
      </div>
    );
  }

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="w-full max-w-5xl h-[80vh] rounded-2xl border border-neutral-800 bg-neutral-950 overflow-hidden flex flex-col"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-800 bg-black">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="w-4 h-4 text-neutral-400 shrink-0" />
          <span className="text-xs font-medium text-neutral-200 truncate">{fileName}</span>
        </div>
        {status === 'ready' && (ext === '.md' || ext === '.markdown' || ext === '.mdx') && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`px-2.5 py-1 rounded-lg text-xs ${
                viewMode === 'preview' ? 'bg-white text-black font-medium' : 'text-neutral-400 hover:text-white'
              }`}
            >
              {t('Weergave', 'Preview')}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('raw')}
              className={`px-2.5 py-1 rounded-lg text-xs ${
                viewMode === 'raw' ? 'bg-white text-black font-medium' : 'text-neutral-400 hover:text-white'
              }`}
            >
              Markdown
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-auto p-6 sm:p-10">
        {status === 'loading' ? (
          <div className="h-full flex items-center justify-center text-xs text-neutral-500">
            {t('Document laden...', 'Loading document...')}
          </div>
        ) : status === 'error' ? (
          <div className="h-full flex items-center justify-center text-xs text-neutral-400">
            {errorMsg}
          </div>
        ) : sanitizedHtml && viewMode === 'preview' ? (
          <div
            className="max-w-3xl mx-auto text-neutral-200 text-sm sm:text-base leading-relaxed space-y-4 [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:text-white [&_h1]:mt-4 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-white [&_h2]:mt-4 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-neutral-100 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_blockquote]:border-l-2 [&_blockquote]:border-neutral-700 [&_blockquote]:pl-4 [&_blockquote]:text-neutral-400 [&_code]:bg-neutral-900 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_pre]:bg-black [&_pre]:border [&_pre]:border-neutral-800 [&_pre]:p-4 [&_pre]:rounded-xl [&_pre]:overflow-x-auto [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-neutral-800 [&_th]:p-2 [&_td]:border [&_td]:border-neutral-800 [&_td]:p-2 [&_a]:underline"
            dangerouslySetInnerHTML={{__html: sanitizedHtml}}
          />
        ) : (
          <div className="max-w-3xl mx-auto text-sm text-neutral-200 whitespace-pre-wrap leading-relaxed">
            {rawText}
          </div>
        )}
      </div>
    </div>
  );
}
