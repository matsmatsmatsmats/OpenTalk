import JSZip from 'jszip';
import {Search, Table} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {getFileExtension} from '../../utils/fileTypes.ts';
import {tr, useLanguage} from '../../i18n/index.tsx';

interface SpreadsheetViewerProps {
  url: string;
  fileName: string;
}

interface ParsedSheet {
  name: string;
  rows: string[][];
}

const MAX_RENDERED_ROWS = 500;
const MAX_PARSED_ROWS_PER_SHEET = 5000;
const MAX_PARSED_COLS = 150;
const MAX_ZIP_XML_BYTES = 15 * 1024 * 1024;
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);

function parseDelimitedText(rawText: string, forceDelimiter?: string): string[][] {
  const clean = rawText.replace(/^\uFEFF/, '');
  if (!clean.trim()) {
    return [];
  }

  let delimiter = forceDelimiter || ',';
  if (!forceDelimiter) {
    const firstLine = clean.split(/\r?\n/, 1)[0] || '';
    const commaCount = (firstLine.match(/,/g) || []).length;
    const semiCount = (firstLine.match(/;/g) || []).length;
    const tabCount = (firstLine.match(/\t/g) || []).length;
    if (tabCount > commaCount && tabCount > semiCount) {
      delimiter = '\t';
    } else if (semiCount > commaCount) {
      delimiter = ';';
    }
  }

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      if (row.length < MAX_PARSED_COLS) {
        row.push(field);
      }
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') {
        i += 1;
      }
      if (row.length < MAX_PARSED_COLS) {
        row.push(field);
      }
      rows.push(row);
      if (rows.length >= MAX_PARSED_ROWS_PER_SHEET) {
        return rows;
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    if (row.length < MAX_PARSED_COLS) {
      row.push(field);
    }
    rows.push(row);
  }
  return rows;
}

function columnLettersToIndex(ref: string): number {
  const match = /^[A-Z]+/i.exec(ref);
  if (!match) {
    return -1;
  }
  let idx = 0;
  const letters = match[0].toUpperCase();
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function formatXmlText(node: Element): string {
  const ts = Array.from(node.getElementsByTagName('*')).filter((el) => el.localName === 't');
  if (ts.length > 0) {
    return ts.map((el) => el.textContent || '').join('');
  }
  return node.textContent || '';
}

async function readZipEntryTextLimited(entry: JSZip.JSZipObject): Promise<string> {
  const bytes = await entry.async('uint8array');
  if (bytes.byteLength > MAX_ZIP_XML_BYTES) {
    throw new Error(
      tr(
        'Spreadsheet is te groot om veilig in de browser te openen.',
        'Spreadsheet is too large to open safely in the browser.',
      ),
    );
  }
  return new TextDecoder('utf-8').decode(bytes);
}

async function parseXlsxWorkbook(buffer: ArrayBuffer): Promise<ParsedSheet[]> {
  const zip = await JSZip.loadAsync(buffer);
  const parser = new DOMParser();

  const sharedStrings: string[] = [];
  const sharedEntry = zip.file('xl/sharedStrings.xml');
  if (sharedEntry) {
    const sstXml = await readZipEntryTextLimited(sharedEntry);
    const sstDoc = parser.parseFromString(sstXml, 'application/xml');
    const siList = Array.from(sstDoc.getElementsByTagName('*')).filter((el) => el.localName === 'si');
    for (const si of siList) {
      sharedStrings.push(formatXmlText(si));
    }
  }

  const workbookEntry = zip.file('xl/workbook.xml');
  const relsEntry = zip.file('xl/_rels/workbook.xml.rels');
  const sheetTargets: Array<{name: string; path: string}> = [];

  if (workbookEntry && relsEntry) {
    const wbXml = await readZipEntryTextLimited(workbookEntry);
    const relsXml = await readZipEntryTextLimited(relsEntry);
    const wbDoc = parser.parseFromString(wbXml, 'application/xml');
    const relsDoc = parser.parseFromString(relsXml, 'application/xml');

    const relMap = new Map<string, string>();
    for (const rel of Array.from(relsDoc.getElementsByTagName('*')).filter(
      (el) => el.localName === 'Relationship',
    )) {
      const id = rel.getAttribute('Id');
      const target = rel.getAttribute('Target');
      if (id && target && !target.startsWith('http://') && !target.startsWith('https://')) {
        const cleanTarget = target.replace(/^\/+/, '');
        relMap.set(id, cleanTarget.startsWith('xl/') ? cleanTarget : `xl/${cleanTarget}`);
      }
    }

    const sheets = Array.from(wbDoc.getElementsByTagName('*')).filter(
      (el) => el.localName === 'sheet',
    );
    for (const sh of sheets) {
      const name = (sh.getAttribute('name') || tr('Blad', 'Sheet')).slice(0, 64);
      const rId =
        sh.getAttribute('r:id') ||
        sh.getAttributeNS(
          'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
          'id',
        ) ||
        '';
      const targetPath = relMap.get(rId);
      if (targetPath && zip.file(targetPath)) {
        sheetTargets.push({name, path: targetPath});
      }
    }
  }

  if (sheetTargets.length === 0) {
    const fallbackFiles = Object.keys(zip.files)
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort();
    fallbackFiles.forEach((p, idx) => {
      sheetTargets.push({name: tr(`Blad ${idx + 1}`, `Sheet ${idx + 1}`), path: p});
    });
  }

  const parsedSheets: ParsedSheet[] = [];
  for (const target of sheetTargets.slice(0, 30)) {
    const entry = zip.file(target.path);
    if (!entry) {
      continue;
    }
    const xml = await readZipEntryTextLimited(entry);
    const doc = parser.parseFromString(xml, 'application/xml');
    const rowEls = Array.from(doc.getElementsByTagName('*')).filter(
      (el) => el.localName === 'row',
    );
    const rows: string[][] = [];

    for (const rowEl of rowEls.slice(0, MAX_PARSED_ROWS_PER_SHEET)) {
      const rowValues: string[] = [];
      const cells = Array.from(rowEl.children).filter((el) => el.localName === 'c');
      let fallbackCol = 0;

      for (const cell of cells) {
        const ref = cell.getAttribute('r') || '';
        const colIdx = ref ? columnLettersToIndex(ref) : fallbackCol;
        fallbackCol = Math.max(fallbackCol + 1, colIdx + 1);
        if (colIdx < 0 || colIdx >= MAX_PARSED_COLS) {
          continue;
        }
        while (rowValues.length <= colIdx) {
          rowValues.push('');
        }

        const cellType = cell.getAttribute('t') || '';
        let val = '';
        if (cellType === 'inlineStr') {
          const isEl = Array.from(cell.children).find((el) => el.localName === 'is');
          val = isEl ? formatXmlText(isEl) : '';
        } else {
          const vEl = Array.from(cell.children).find((el) => el.localName === 'v');
          const rawVal = vEl?.textContent || '';
          if (cellType === 's') {
            const idx = Number.parseInt(rawVal, 10);
            val = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
          } else if (cellType === 'b') {
            val = rawVal === '1' ? tr('WAAR', 'TRUE') : tr('ONWAAR', 'FALSE');
          } else {
            val = rawVal;
          }
        }
        rowValues[colIdx] = val;
      }

      rows.push(rowValues);
    }

    parsedSheets.push({name: target.name, rows});
  }

  if (parsedSheets.length === 0) {
    throw new Error(tr('Geen werkbladen gevonden in dit Excel-bestand.', 'No sheets found in this Excel file.'));
  }
  return parsedSheets;
}

async function parseOdsWorkbook(buffer: ArrayBuffer): Promise<ParsedSheet[]> {
  const zip = await JSZip.loadAsync(buffer);
  const contentEntry = zip.file('content.xml');
  if (!contentEntry) {
    throw new Error(tr('Ongeldig ODS-bestand.', 'Invalid ODS file.'));
  }
  const xml = await readZipEntryTextLimited(contentEntry);
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, 'application/xml');
  const tables = Array.from(doc.getElementsByTagName('*')).filter(
    (el) => el.localName === 'table',
  );

  const sheets: ParsedSheet[] = [];
  for (const [idx, table] of tables.slice(0, 30).entries()) {
    const name = (table.getAttribute('table:name') || tr(`Blad ${idx + 1}`, `Sheet ${idx + 1}`)).slice(0, 64);
    const rowEls = Array.from(table.children).filter((el) => el.localName === 'table-row');
    const rows: string[][] = [];

    for (const rowEl of rowEls.slice(0, MAX_PARSED_ROWS_PER_SHEET)) {
      const rowValues: string[] = [];
      const cellEls = Array.from(rowEl.children).filter(
        (el) => el.localName === 'table-cell' || el.localName === 'covered-table-cell',
      );
      for (const cell of cellEls) {
        const repeatRaw = Number.parseInt(
          cell.getAttribute('table:number-columns-repeated') || '1',
          10,
        );
        const repeat = Number.isFinite(repeatRaw) && repeatRaw > 0 ? Math.min(repeatRaw, 32) : 1;
        const text = Array.from(cell.getElementsByTagName('*'))
          .filter((el) => el.localName === 'p')
          .map((p) => p.textContent || '')
          .join('\n');
        for (let r = 0; r < repeat && rowValues.length < MAX_PARSED_COLS; r += 1) {
          rowValues.push(text);
        }
      }
      if (rowValues.some((v) => v.length > 0)) {
        rows.push(rowValues);
      }
    }
    sheets.push({name, rows});
  }

  return sheets.length > 0 ? sheets : [{name: tr('Blad 1', 'Sheet 1'), rows: []}];
}

export function SpreadsheetViewer({url, fileName}: SpreadsheetViewerProps) {
  const {t} = useLanguage();
  const [sheets, setSheets] = useState<ParsedSheet[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setErrorMsg('');

    const ext = getFileExtension(fileName || url);

    const load = async () => {
      if (ext === '.xls') {
        throw new Error(
          tr(
            'Oudere binaire .xls-bestanden worden niet direct weergegeven om veiligheidsredenen. Download het bestand of sla het op als .xlsx of .csv.',
            'Older binary .xls files are not previewed directly for security reasons. Download the file or save it as .xlsx or .csv.',
          ),
        );
      }

      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(tr('Kon bestand niet laden.', 'Could not load file.'));
      }

      let parsed: ParsedSheet[] = [];
      if (ext === '.csv' || ext === '.tsv') {
        const text = await res.text();
        parsed = [{name: tr('Gegevens', 'Data'), rows: parseDelimitedText(text, ext === '.tsv' ? '\t' : undefined)}];
      } else if (ext === '.ods') {
        const buffer = await res.arrayBuffer();
        parsed = await parseOdsWorkbook(buffer);
      } else {
        const buffer = await res.arrayBuffer();
        parsed = await parseXlsxWorkbook(buffer);
      }

      if (!cancelled) {
        setSheets(parsed);
        setActiveSheetIdx(0);
        setStatus('ready');
      }
    };

    load().catch((err) => {
      if (!cancelled) {
        setErrorMsg(
          err instanceof Error ? err.message : tr('Kon spreadsheet niet openen.', 'Could not open spreadsheet.'),
        );
        setStatus('error');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [url, fileName]);

  // Keep reference to EXCEL_EPOCH_MS cleanly unused-safe if needed later
  void EXCEL_EPOCH_MS;

  const activeSheet = sheets[activeSheetIdx] ?? {name: t('Blad 1', 'Sheet 1'), rows: []};

  const {headerRow, filteredRows, totalCols, truncated} = useMemo(() => {
    const allRows = activeSheet.rows;
    const cols = allRows.reduce((max, r) => Math.max(max, r.length), 0);
    const header = allRows[0] ?? [];
    const body = allRows.slice(1);
    const q = search.trim().toLowerCase();
    const matching = q
      ? body.filter((row) => row.some((cell) => cell.toLowerCase().includes(q)))
      : body;
    return {
      headerRow: header,
      filteredRows: matching.slice(0, MAX_RENDERED_ROWS),
      totalCols: cols,
      truncated: matching.length > MAX_RENDERED_ROWS,
      totalMatches: matching.length,
    };
  }, [activeSheet.rows, search]);

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="w-full max-w-6xl h-[80vh] rounded-2xl border border-neutral-800 bg-neutral-950 overflow-hidden flex flex-col"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-neutral-800 bg-black">
        <div className="flex items-center gap-2.5 min-w-0">
          <Table className="w-4 h-4 text-neutral-400 shrink-0" />
          <span className="text-xs font-medium text-neutral-200 truncate">{fileName}</span>
          {status === 'ready' && (
            <span className="text-[11px] text-neutral-500 tabular-nums shrink-0">
              {t(
                `${activeSheet.rows.length} rijen · ${totalCols} kolommen`,
                `${activeSheet.rows.length} rows · ${totalCols} columns`,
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
            placeholder={t('Zoeken in cellen...', 'Search cells...')}
            className="w-full bg-neutral-900 border border-neutral-800 focus:border-neutral-600 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white placeholder-neutral-500 outline-none"
          />
        </div>
      </div>

      {sheets.length > 1 && (
        <div className="flex items-center gap-1 px-4 py-2 border-b border-neutral-900 bg-neutral-950 overflow-x-auto">
          {sheets.map((sheet, idx) => (
            <button
              key={sheet.name + idx}
              type="button"
              onClick={() => setActiveSheetIdx(idx)}
              className={`px-3 py-1 rounded-lg text-xs whitespace-nowrap transition-colors ${
                idx === activeSheetIdx
                  ? 'bg-white text-black font-medium'
                  : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
              }`}
            >
              {sheet.name}
            </button>
          ))}
        </div>
      )}

      <div className="flex-1 overflow-auto">
        {status === 'loading' ? (
          <div className="h-full flex items-center justify-center text-xs text-neutral-500">
            {t('Spreadsheet laden...', 'Loading spreadsheet...')}
          </div>
        ) : status === 'error' ? (
          <div className="h-full flex items-center justify-center text-xs text-neutral-400 p-6 text-center max-w-md mx-auto">
            {errorMsg}
          </div>
        ) : activeSheet.rows.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-neutral-500">
            {t('Dit werkblad is leeg.', 'This sheet is empty.')}
          </div>
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 bg-neutral-900 text-neutral-200">
              <tr>
                <th className="px-3 py-2 border-b border-r border-neutral-800 text-neutral-500 font-medium w-12 text-right tabular-nums">
                  #
                </th>
                {Array.from({length: totalCols}).map((_, colIdx) => (
                  <th
                    key={colIdx}
                    className="px-3 py-2 border-b border-r border-neutral-800 font-semibold whitespace-nowrap max-w-[260px] truncate"
                    title={headerRow[colIdx] ?? ''}
                  >
                    {headerRow[colIdx] || t(`Kolom ${colIdx + 1}`, `Column ${colIdx + 1}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-900">
              {filteredRows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-neutral-900/60 transition-colors">
                  <td className="px-3 py-1.5 border-r border-neutral-900 text-neutral-600 text-right tabular-nums">
                    {rIdx + 2}
                  </td>
                  {Array.from({length: totalCols}).map((_, colIdx) => {
                    const val = row[colIdx] ?? '';
                    return (
                      <td
                        key={colIdx}
                        className="px-3 py-1.5 border-r border-neutral-900 text-neutral-300 max-w-[260px] truncate"
                        title={val}
                      >
                        {val}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {truncated && (
        <div className="px-4 py-1.5 border-t border-neutral-900 bg-black text-[11px] text-neutral-500">
          {t(
            `Eerste ${MAX_RENDERED_ROWS} rijen weergegeven. Download het bestand om alle rijen te bekijken.`,
            `Showing the first ${MAX_RENDERED_ROWS} rows. Download the file to view all rows.`,
          )}
        </div>
      )}
    </div>
  );
}
