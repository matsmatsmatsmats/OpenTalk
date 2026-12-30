export const QUICK_REACT_EMOJIS = ['👍', '❤️', '😂', '😮', '😢'] as const;

export interface EmojiCategory {
  id: string;
  label: string;
  labelEn: string;
  icon: string;
  emojis: string[];
}

export const EMOJI_CATEGORIES: EmojiCategory[] = [
  {
    id: 'smileys',
    label: 'Smileys',
    labelEn: 'Smileys',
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
    labelEn: 'Gestures & hearts',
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
    labelEn: 'Animals & nature',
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
    labelEn: 'Food & drink',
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
    labelEn: 'Activities',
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
    labelEn: 'Travel & places',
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
    labelEn: 'Objects & symbols',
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
  '👍': 'duim goed top like ok ja prima thumbs up yes good',
  '👎': 'duim omlaag slecht nee dislike thumbs down no bad',
  '❤️': 'hart liefde rood love hartje heart red',
  '😂': 'lach lachen huilen lol grappig haha laugh crying funny joy',
  '🤣': 'lach lol grappig rollen haha rofl laughing funny',
  '😮': 'oh wow verbaasd verrast omg surprised shocked',
  '😢': 'huilen verdrietig traan sad cry tear',
  '😭': 'huilen keihard verdrietig sob crying sad',
  '😡': 'boos kwaad angry mad rage',
  '🥰': 'liefde hartjes verliefd love hearts smiling',
  '😍': 'verliefd hartjes mooi love heart eyes',
  '🔥': 'vuur fire vet cool lit flame',
  '✨': 'sterren sparkle nieuw glans sparkles magic new',
  '🎉': 'feest party hoera gefeliciteerd celebrate confetti congrats',
  '🙏': 'bedankt dankjewel please bidden thanks thank you pray',
  '👏': 'klappen applaus goedzo bravo clap applause',
  '💪': 'sterk spierballen kracht strong muscle power',
  '👀': 'ogen kijken zien eyes look see',
  '🤔': 'denken vraag hmm thinking question wonder',
  '😎': 'cool zonnebril baas sunglasses boss',
  '🥳': 'feest jarig party birthday celebrate',
  '🤩': 'sterren wow geweldig star struck amazed awesome',
  '💯': 'honderd procent perfect hundred score',
  '✅': 'check klaar ja goed done yes checkmark',
  '❌': 'nee fout kruis no wrong cross x',
  '💀': 'dood schedel lol dead skull',
  '🤝': 'hand deal afgesproken handshake agree',
  '🫶': 'hart handen liefde heart hands love',
  '🇳🇱': 'nederland vlag nl netherlands dutch flag',
  '🇧🇪': 'belgie vlag be belgium flag',
  '🇺🇸': 'amerika verenigde staten vlag usa united states flag',
  '🇬🇧': 'engeland verenigd koninkrijk vlag uk british flag',
  '⚽': 'voetbal sport football soccer',
  '🍕': 'pizza eten food',
  '☕': 'koffie drinken coffee drink',
  '🐶': 'hond dier dog animal puppy',
  '🐱': 'kat poes dier cat animal kitty',
  '🚀': 'raket snel ruimte rocket fast space launch',
  '💡': 'idee lamp idea bulb light',
  '🎵': 'muziek lied music song note',
  '❓': 'vraagteken vraag question mark',
};

export function filterEmojis(query: string): string[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return [];
  }
  const seen = new Set<string>();
  const matches: string[] = [];
  for (const cat of EMOJI_CATEGORIES) {
    const catMatches =
      cat.label.toLowerCase().includes(q) || cat.labelEn.toLowerCase().includes(q);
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
