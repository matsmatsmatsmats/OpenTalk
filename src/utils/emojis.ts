export const QUICK_REACT_EMOJIS = ['👍', '❤️', '😂', '😮', '😢'] as const;

export interface EmojiCategory {
  id: string;
  label: string;
  icon: string;
  emojis: string[];
}

export const EMOJI_CATEGORIES: EmojiCategory[] = [
  {
    id: 'smileys',
    label: 'Smileys',
    icon: '😀',
    emojis: [
      '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '🙃',
      '😉', '😊', '😇', '🥰', '😍', '🤩', '😘', '😗', '😚', '😙',
      '🥲', '😋', '😛', '😜', '🤪', '😝', '🤑', '🤗', '🤭', '🤫',
      '🤔', '🫡', '🤐', '🤨', '😐', '😑', '😶', '🫥', '😏', '😒',
      '🙄', '😬', '😮‍💨', '🤥', '😌', '😔', '😪', '🤤', '😴', '😷',
      '🤒', '🤕', '🤢', '🤮', '🤧', '🥵', '🥶', '🥴', '😵', '😵‍💫',
      '🤯', '🤠', '🥳', '🥸', '😎', '🤓', '🧐', '😕', '🫤', '😟',
      '🙁', '☹️', '😮', '😯', '😲', '😳', '🥺', '🥹', '😦', '😧',
      '😨', '😰', '😥', '😢', '😭', '😱', '😖', '😣', '😞', '😓',
      '😩', '😫', '🥱', '😤', '😡', '😠', '🤬', '😈', '👿', '💀',
      '☠️', '💩', '🤡', '👹', '👺', '👻', '👽', '👾', '🤖', '😺',
      '😸', '😹', '😻', '😼', '😽', '🙀', '😿', '😾',
    ],
  },
  {
    id: 'people',
    label: 'Gebaren & harten',
    icon: '👋',
    emojis: [
      '👍', '👎', '👌', '🤌', '🤏', '✌️', '🤞', '🫰', '🤟', '🤘',
      '🤙', '👈', '👉', '👆', '🖕', '👇', '☝️', '🫵', '👋', '🤚',
      '🖐️', '✋', '🖖', '🫱', '🫲', '🫳', '🫴', '👏', '🙌', '🫶',
      '👐', '🤲', '🤝', '🙏', '✍️', '💅', '🤳', '💪', '🦾', '🦵',
      '🦶', '👂', '🦻', '👃', '🧠', '👀', '👁️', '👅', '👄', '🫦',
      '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔',
      '❤️‍🔥', '❤️‍🩹', '❣️', '💕', '💞', '💓', '💗', '💖', '💘', '💝',
      '💟', '♥️', '💯', '💢', '💥', '💫', '💦', '💨', '🕳️', '💬',
      '💭', '💤', '🔥', '✨', '⭐', '🌟', '🎉', '🎊', '🎈', '🎁',
    ],
  },
  {
    id: 'animals',
    label: 'Dieren & natuur',
    icon: '🐶',
    emojis: [
      '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐻‍❄️', '🐨',
      '🐯', '🦁', '🐮', '🐷', '🐸', '🐵', '🙈', '🙉', '🙊', '🐒',
      '🐔', '🐧', '🐦', '🐤', '🐣', '🐥', '🦆', '🦅', '🦉', '🦇',
      '🐺', '🐗', '🐴', '🦄', '🐝', '🪱', '🐛', '🦋', '🐌', '🐞',
      '🐜', '🪰', '🪲', '🪳', '🐢', '🐍', '🦎', '🦖', '🦕', '🐙',
      '🦑', '🦐', '🦞', '🦀', '🐡', '🐠', '🐟', '🐬', '🐳', '🐋',
      '🦈', '🐊', '🐅', '🐆', '🦓', '🦍', '🦧', '🐘', '🦛', '🦏',
      '🐪', '🐫', '🦒', '🦘', '🌸', '💮', '🌹', '🥀', '🌺', '🌻',
      '🌼', '🌷', '🌱', '🪴', '🌲', '🌳', '🌴', '🌵', '🍀', '🍁',
      '🍂', '🍃', '☀️', '🌤️', '⛅', '🌧️', '⛈️', '🌩️', '❄️', '🌈',
      '🌙', '⚡', '🌊', '💧',
    ],
  },
  {
    id: 'food',
    label: 'Eten & drinken',
    icon: '🍕',
    emojis: [
      '🍏', '🍎', '🍐', '🍊', '🍋', '🍌', '🍉', '🍇', '🍓', '🫐',
      '🍈', '🍒', '🍑', '🥭', '🍍', '🥥', '🥝', '🍅', '🍆', '🥑',
      '🥦', '🥬', '🥒', '🌶️', '🫑', '🌽', '🥕', '🫒', '🧄', '🧅',
      '🥔', '🍠', '🥐', '🥯', '🍞', '🥖', '🥨', '🧀', '🥚', '🍳',
      '🧈', '🥞', '🧇', '🥓', '🥩', '🍗', '🍖', '🌭', '🍔', '🍟',
      '🍕', '🫓', '🥪', '🥙', '🧆', '🌮', '🌯', '🥗', '🍝', '🍜',
      '🍲', '🍛', '🍣', '🍱', '🥟', '🍤', '🍙', '🍚', '🍦', '🍧',
      '🍨', '🍩', '🍪', '🎂', '🍰', '🧁', '🥧', '🍫', '🍬', '🍭',
      '🍿', '☕', '🍵', '🧃', '🥤', '🧋', '🍺', '🍻', '🥂', '🍷',
    ],
  },
  {
    id: 'activities',
    label: 'Activiteiten',
    icon: '⚽',
    emojis: [
      '⚽', '🏀', '🏈', '⚾', '🥎', '🎾', '🏐', '🏉', '🥏', '🎱',
      '🪀', '🏓', '🏸', '🏒', '🏑', '🥍', '🏏', '🪃', '🥅', '⛳',
      '🪁', '🏹', '🎣', '🤿', '🥊', '🥋', '🎽', '🛹', '🛼', ' sled'.trim(),
      '⛸️', '🎿', '🏂', '🏋️', '🤸', '🚴', '🏊', '🏆', '🥇', '🥈',
      '🥉', '🏅', '🎖️', '🎫', '🎟️', '🎪', '🎭', '🎨', '🎬', '🎤',
      '🎧', '🎼', '🎹', '🥁', '🎷', '🎺', '🎸', '🪕', '🎻', '🎲',
      '♟️', '🎯', '🎳', '🎮', '🕹️', '🧩', '🎰',
    ],
  },
  {
    id: 'travel',
    label: 'Reizen & plekken',
    icon: '🚗',
    emojis: [
      '🚗', '🚕', '🚙', '🚌', '🚎', '🏎️', '🚓', '🚑', '🚒', '🚐',
      '🛻', '🚚', '🚛', '🚜', '🛵', '🏍️', '🚲', '🛴', '🚨', '🚔',
      '✈️', '🛫', '🛬', '🚀', '🛸', '🚁', '⛵', '🚤', '🚢', '🚂',
      '🚆', '🚇', '🏠', '🏡', '🏢', '🏫', '🏥', '🏦', '🏨', '🏰',
      '🗼', '🗽', '⛪', '🕌', '🏖️', '🏝️', '🏔️', '🌋', '🏕️', '🌍',
      '🌎', '🌏', '🗺️', '🧭',
    ],
  },
  {
    id: 'objects',
    label: 'Voorwerpen & symbolen',
    icon: '💡',
    emojis: [
      '⌚', '📱', '💻', '⌨️', '🖥️', '🖨️', '🖱️', '🕹️', '💾', '💿',
      '📷', '📹', '🎥', '📞', '☎️', '📺', '📻', '⏰', '🔋', '🔌',
      '💡', '🔦', '🕯️', '💸', '💵', '💰', '💳', '💎', '⚖️', '🔧',
      '🔨', '🛠️', '⚙️', '🔒', '🔓', '🔑', '🗝️', '📦', '📬', '✏️',
      '🖊️', '📝', '📚', '📖', '📌', '📍', '📎', '✂️', '🗑️', '✅',
      '❌', '❓', '❗', '‼️', '⁉️', '⚠️', '🚫', '♻️', '➕', '➖',
      '🎵', '🎶', '🔔', '🔕', '📢', '📣', '🔍', '🔎', '⏳', '⌛',
      '🏳️', '🏴', '🏁', '🚩', '🇳🇱', '🇧🇪', '🇩🇪', '🇬🇧', '🇫🇷', '🇪🇸',
      '🇮🇹', '🇺🇸', '🇨🇦', '🇯🇵', '🇧🇷', '🇲🇦', '🇹🇷', '🇵🇱',
    ],
  },
];

// Clean up any accidental non-emoji token
EMOJI_CATEGORIES.forEach((cat) => {
  cat.emojis = cat.emojis.filter((e) => /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(e));
});

const EMOJI_KEYWORDS: Record<string, string> = {
  '👍': 'duim goed top like ok ja prima',
  '👎': 'duim omlaag slecht nee dislike',
  '❤️': 'hart liefde rood love hartje',
  '😂': 'lach lachen huilen lol grappig haha',
  '🤣': 'lach lol grappig rollen haha',
  '😮': 'oh wow verbaasd verrast omg',
  '😢': 'huilen verdrietig traan sad',
  '😭': 'huilen keihard verdrietig',
  '😡': 'boos kwaad angry',
  '🥰': 'liefde hartjes verliefd',
  '😍': 'verliefd hartjes mooi',
  '🔥': 'vuur fire vet cool lit',
  '✨': 'sterren sparkle nieuw glans',
  '🎉': 'feest party hoera gefeliciteerd',
  '🙏': 'bedankt dankjewel please bidden',
  '👏': 'klappen applaus goedzo bravo',
  '💪': 'sterk spierballen kracht',
  '👀': 'ogen kijken zien',
  '🤔': 'denken vraag hmm',
  '😎': 'cool zonnebril baas',
  '🥳': 'feest jarig party',
  '🤩': 'sterren wow geweldig',
  '💯': 'honderd procent perfect',
  '✅': 'check klaar ja goed',
  '❌': 'nee fout kruis',
  '💀': 'dood schedel lol',
  '🤝': 'hand deal afgesproken',
  '🫶': 'hart handen liefde',
  '🇳🇱': 'nederland vlag nl',
  '🇧🇪': 'belgie vlag be',
  '⚽': 'voetbal sport',
  '🍕': 'pizza eten',
  '☕': 'koffie drinken',
  '🐶': 'hond dier',
  '🐱': 'kat poes dier',
  '🚀': 'raket snel ruimte',
  '💡': 'idee lamp',
  '🎵': 'muziek lied',
  '❓': 'vraagteken vraag',
};

export function filterEmojis(query: string): string[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return [];
  }
  const seen = new Set<string>();
  const matches: string[] = [];
  for (const cat of EMOJI_CATEGORIES) {
    const catMatches = cat.label.toLowerCase().includes(q);
    for (const emoji of cat.emojis) {
      if (seen.has(emoji)) {
        continue;
      }
      const kw = EMOJI_KEYWORDS[emoji] || '';
      if (catMatches || emoji.includes(q) || kw.includes(q)) {
        seen.add(emoji);
        matches.push(emoji);
      }
    }
  }
  return matches;
}

const EMOJI_GRAPHEME_RE =
  /^(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3)$/u;

function splitGraphemes(text: string): string[] {
  const SegmenterCtor = (Intl as unknown as {
    Segmenter?: new (locales?: string, options?: {granularity: 'grapheme'}) => {
      segment(input: string): Iterable<{segment: string}>;
    };
  }).Segmenter;
  if (typeof SegmenterCtor === 'function') {
    const seg = new SegmenterCtor(undefined, {granularity: 'grapheme'});
    return Array.from(seg.segment(text), (s) => s.segment);
  }
  return Array.from(text);
}

/**
 * Returns the number of emoji graphemes if `text` consists strictly of 1–6 emojis
 * (with optional whitespace between them), otherwise returns 0.
 */
export function getEmojiOnlyCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 64) {
    return 0;
  }
  const graphemes = splitGraphemes(trimmed).filter((g) => g.trim().length > 0);
  if (graphemes.length === 0 || graphemes.length > 6) {
    return 0;
  }
  for (const g of graphemes) {
    if (!EMOJI_GRAPHEME_RE.test(g)) {
      return 0;
    }
  }
  return graphemes.length;
}

export function isSingleValidEmoji(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 32) {
    return false;
  }
  const graphemes = splitGraphemes(trimmed);
  return graphemes.length === 1 && EMOJI_GRAPHEME_RE.test(graphemes[0]);
}
