import {Plus, Search, X} from 'lucide-react';
import {useMemo, useState} from 'react';
import {useLanguage} from '../i18n/index.tsx';
import {EMOJI_CATEGORIES, filterEmojis, QUICK_REACT_EMOJIS} from '../utils/emojis.ts';

interface QuickEmojiBarProps {
  onSelectEmoji: (emoji: string) => void;
  onExpand: () => void;
  selectedEmojis?: Set<string>;
  ariaLabel?: string;
}

export function QuickEmojiBar({
  onSelectEmoji,
  onExpand,
  selectedEmojis,
  ariaLabel,
}: QuickEmojiBarProps) {
  const {t} = useLanguage();
  return (
    <div
      role="toolbar"
      aria-label={ariaLabel ?? t('Snelle emoji’s', 'Quick emojis')}
      className="inline-flex items-center gap-1 rounded-full border border-neutral-800 bg-neutral-950/95 backdrop-blur-md px-2 py-1.5 shadow-2xl"
    >
      {QUICK_REACT_EMOJIS.map((emoji) => {
        const isSelected = Boolean(selectedEmojis?.has(emoji));
        return (
          <button
            key={emoji}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelectEmoji(emoji);
            }}
            aria-label={`Emoji ${emoji}`}
            aria-pressed={selectedEmojis ? isSelected : undefined}
            className={`w-9 h-9 rounded-full flex items-center justify-center text-xl leading-none transition-transform duration-100 hover:scale-125 active:scale-95 ${
              isSelected
                ? 'bg-neutral-800 ring-1 ring-white/40'
                : 'hover:bg-neutral-800/80'
            }`}
          >
            {emoji}
          </button>
        );
      })}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onExpand();
        }}
        aria-label={t('Alle emoji’s bekijken', 'Browse all emojis')}
        title={t('Alle emoji’s', 'All emojis')}
        className="w-9 h-9 rounded-full flex items-center justify-center text-neutral-300 hover:text-white bg-neutral-900 hover:bg-neutral-800 transition-colors shrink-0"
      >
        <Plus className="w-4 h-4" />
      </button>
    </div>
  );
}

interface FullEmojiPickerProps {
  onSelectEmoji: (emoji: string) => void;
  onClose?: () => void;
  selectedEmojis?: Set<string>;
}

export function FullEmojiPicker({
  onSelectEmoji,
  onClose,
  selectedEmojis,
}: FullEmojiPickerProps) {
  const {t} = useLanguage();
  const [activeCategoryId, setActiveCategoryId] = useState(EMOJI_CATEGORIES[0].id);
  const [searchQuery, setSearchQuery] = useState('');

  const searchResults = useMemo(() => filterEmojis(searchQuery), [searchQuery]);
  const activeCategory = useMemo(
    () => EMOJI_CATEGORIES.find((c) => c.id === activeCategoryId) ?? EMOJI_CATEGORIES[0],
    [activeCategoryId],
  );

  const displayedEmojis = searchQuery.trim() ? searchResults : activeCategory.emojis;

  return (
    <div
      role="dialog"
      aria-label={t('Alle emoji’s', 'All emojis')}
      onClick={(e) => e.stopPropagation()}
      className="w-[min(calc(100vw-1.5rem),21rem)] rounded-2xl border border-neutral-800 bg-neutral-950/95 backdrop-blur-md shadow-2xl overflow-hidden flex flex-col"
    >
      <div className="p-2.5 border-b border-neutral-800/80 flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-neutral-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('Zoek emoji...', 'Search emoji...')}
            aria-label={t('Zoek emoji', 'Search emoji')}
            className="w-full h-8 pl-8 pr-3 rounded-xl bg-neutral-900 border border-neutral-800 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-neutral-600"
          />
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Sluiten', 'Close')}
            className="w-8 h-8 rounded-xl flex items-center justify-center text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {!searchQuery.trim() && (
        <div className="flex items-center gap-1 px-2 py-1.5 border-b border-neutral-800/60 overflow-x-auto no-scrollbar">
          {EMOJI_CATEGORIES.map((cat) => {
            const isActive = cat.id === activeCategoryId;
            const catLabel = t(cat.label, cat.labelEn);
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCategoryId(cat.id)}
                title={catLabel}
                aria-label={catLabel}
                className={`w-8 h-8 rounded-xl flex items-center justify-center text-base shrink-0 transition-colors ${
                  isActive
                    ? 'bg-neutral-800 text-white'
                    : 'opacity-65 hover:opacity-100 hover:bg-neutral-900'
                }`}
              >
                {cat.icon}
              </button>
            );
          })}
        </div>
      )}

      <div className="p-2 max-h-56 overflow-y-auto">
        {searchQuery.trim() && (
          <p className="px-1 pb-1.5 text-[11px] font-medium text-neutral-500">
            {t(
              `Zoekresultaten (${displayedEmojis.length})`,
              `Search results (${displayedEmojis.length})`,
            )}
          </p>
        )}
        {!searchQuery.trim() && (
          <p className="px-1 pb-1.5 text-[11px] font-medium text-neutral-500">
            {t(activeCategory.label, activeCategory.labelEn)}
          </p>
        )}
        {displayedEmojis.length === 0 ? (
          <p className="py-6 text-center text-xs text-neutral-500">
            {t("Geen emoji's gevonden", 'No emojis found')}
          </p>
        ) : (
          <div className="grid grid-cols-8 gap-0.5">
            {displayedEmojis.map((emoji) => {
              const isSelected = Boolean(selectedEmojis?.has(emoji));
              return (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => onSelectEmoji(emoji)}
                  aria-label={`Emoji ${emoji}`}
                  aria-pressed={selectedEmojis ? isSelected : undefined}
                  className={`aspect-square rounded-lg flex items-center justify-center text-xl leading-none transition-transform duration-100 hover:scale-115 active:scale-95 ${
                    isSelected
                      ? 'bg-neutral-800 ring-1 ring-white/40'
                      : 'hover:bg-neutral-800/80'
                  }`}
                >
                  {emoji}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
