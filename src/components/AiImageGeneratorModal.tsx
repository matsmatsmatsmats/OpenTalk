import {
  Check,
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  Maximize2,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {useCallback, useEffect, useRef, useState} from 'react';
import {tr, translateServerMessage, useLanguage} from '../i18n/index.tsx';
import {
  TRANSITION_BACKDROP,
  TRANSITION_LIGHTBOX_FRAME,
  TRANSITION_MICRO_CONTROL,
  TRANSITION_STUDIO_APERTURE,
  TRANSITION_VIEW_CROSSFADE,
} from '../utils/motionPresets.ts';
import {preloadImageUrl} from '../utils/imagePreloader.ts';
import {getInMemoryAuthToken} from '../hooks/useTalkChat.ts';

interface AiImageGeneratorModalProps {
  open: boolean;
  purpose?: 'chat' | 'sticker' | 'background';
  initialPrompt?: string;
  initialStyle?: StyleId;
  initialImages?: (string | null)[];
  onStateChange?: (prompt: string, style: StyleId, images: (string | null)[]) => void;
  onClose: () => void;
  onSelectGeneratedImage: (file: File, promptText?: string) => void;
}

const MAX_PROMPT_LENGTH = 400;
const SLOT_INDICES = [0, 1] as const;

type StyleId = 'none' | 'handheld' | 'photorealistic' | 'sticker' | '3d-render' | 'pixel-art';

interface StyleOption {
  id: StyleId;
  label: string;
  labelEn: string;
  imageSrc?: string;
}

const STYLES: StyleOption[] = [
  {
    id: 'none',
    label: 'Geen stijl',
    labelEn: 'No style',
  },
  {
    id: 'handheld',
    label: 'Handheld foto',
    labelEn: 'Handheld photo',
    imageSrc: '/assets/aistudio/image_39145810.jpg',
  },
  {
    id: 'photorealistic',
    label: 'Fotorealistisch',
    labelEn: 'Photorealistic',
    imageSrc: '/assets/aistudio/image_918d4aa5.jpg',
  },
  {
    id: 'sticker',
    label: 'Sticker',
    labelEn: 'Sticker',
    imageSrc: '/assets/aistudio/image_77b4d6cf.jpg',
  },
  {
    id: '3d-render',
    label: '3D render',
    labelEn: '3D render',
    imageSrc: '/assets/aistudio/image_edeeb0df.jpg',
  },
  {
    id: 'pixel-art',
    label: 'Pixel art',
    labelEn: 'Pixel art',
    imageSrc: '/assets/aistudio/image_5f6ad666.jpg',
  },
];

async function dataUrlToFile(dataUrl: string, fileName: string): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], fileName, {type: blob.type || 'image/png'});
}

interface OrganicBlobSeed {
  homeX: number;
  homeY: number;
  driftAx: number;
  driftAy: number;
  freqX: number;
  freqY: number;
  phaseX: number;
  phaseY: number;
  baseRadius: number;
  stretchFreqX: number;
  stretchFreqY: number;
  stretchPhaseX: number;
  stretchPhaseY: number;
  color: string;
  harmonics: Array<{
    f1: number;
    f2: number;
    p1: number;
    p2: number;
    a1: number;
    a2: number;
  }>;
}

function createOrganicSeeds(): OrganicBlobSeed[] {
  const palette = [
    'rgba(255, 255, 255, 0.52)',
    'rgba(235, 235, 235, 0.36)',
    'rgba(0, 0, 0, 0.85)',
    'rgba(255, 255, 255, 0.40)',
    'rgba(170, 170, 170, 0.32)',
    'rgba(0, 0, 0, 0.82)',
    'rgba(245, 245, 245, 0.34)',
    'rgba(110, 110, 110, 0.28)',
    'rgba(0, 0, 0, 0.78)',
  ];

  const vertexCount = 9;
  return palette.map((color, idx) => {
    const isDarkCutout = color.startsWith('rgba(0');
    const harmonics = Array.from({length: vertexCount}, () => ({
      f1: 0.9 + Math.random() * 1.4,
      f2: 1.5 + Math.random() * 1.8,
      p1: Math.random() * Math.PI * 2,
      p2: Math.random() * Math.PI * 2,
      a1: 0.18 + Math.random() * 0.24,
      a2: 0.1 + Math.random() * 0.18,
    }));

    return {
      homeX: 0.18 + Math.random() * 0.64,
      homeY: 0.18 + Math.random() * 0.64,
      driftAx: 0.18 + Math.random() * 0.26,
      driftAy: 0.18 + Math.random() * 0.26,
      freqX: 0.28 + Math.random() * 0.42 + idx * 0.03,
      freqY: 0.25 + Math.random() * 0.44 + idx * 0.02,
      phaseX: Math.random() * Math.PI * 2,
      phaseY: Math.random() * Math.PI * 2,
      baseRadius: isDarkCutout ? 0.22 + Math.random() * 0.16 : 0.26 + Math.random() * 0.18,
      stretchFreqX: 0.45 + Math.random() * 0.65,
      stretchFreqY: 0.42 + Math.random() * 0.68,
      stretchPhaseX: Math.random() * Math.PI * 2,
      stretchPhaseY: Math.random() * Math.PI * 2,
      color,
      harmonics,
    };
  });
}

function MorphingBwPlaceholder({slot}: {slot: number}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    const size = 112;
    canvas.width = size;
    canvas.height = size;

    const seeds = createOrganicSeeds();
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const startOffset = slot * 11.73 + Math.random() * 20;
    const startTime = performance.now();
    let rafId = 0;

    const drawFrame = (now: number) => {
      const t = (now - startTime) * 0.001 + startOffset;

      ctx.fillStyle = '#040404';
      ctx.fillRect(0, 0, size, size);

      for (const blob of seeds) {
        const cx = (blob.homeX + Math.sin(t * blob.freqX + blob.phaseX) * blob.driftAx) * size;
        const cy = (blob.homeY + Math.cos(t * blob.freqY + blob.phaseY) * blob.driftAy) * size;

        const scaleX = 1 + 0.38 * Math.sin(t * blob.stretchFreqX + blob.stretchPhaseX);
        const scaleY = 1 + 0.38 * Math.cos(t * blob.stretchFreqY + blob.stretchPhaseY);
        const radius = blob.baseRadius * size;
        const count = blob.harmonics.length;

        const pts: Array<{x: number; y: number}> = [];
        for (let i = 0; i < count; i += 1) {
          const angle = (i / count) * Math.PI * 2;
          const h = blob.harmonics[i];
          const deform =
            1 +
            h.a1 * Math.sin(t * h.f1 + h.p1) +
            h.a2 * Math.cos(t * h.f2 + h.p2);
          const rx = radius * scaleX * deform;
          const ry = radius * scaleY * deform;
          pts.push({
            x: cx + Math.cos(angle) * rx,
            y: cy + Math.sin(angle) * ry,
          });
        }

        ctx.beginPath();
        const last = pts[count - 1];
        const first = pts[0];
        ctx.moveTo((last.x + first.x) * 0.5, (last.y + first.y) * 0.5);
        for (let i = 0; i < count; i += 1) {
          const curr = pts[i];
          const next = pts[(i + 1) % count];
          ctx.quadraticCurveTo(
            curr.x,
            curr.y,
            (curr.x + next.x) * 0.5,
            (curr.y + next.y) * 0.5,
          );
        }
        ctx.closePath();
        ctx.fillStyle = blob.color;
        ctx.fill();
      }

      if (!prefersReducedMotion) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    rafId = window.requestAnimationFrame(drawFrame);
    return () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [slot]);

  return (
    <div
      aria-hidden="true"
      className="relative w-full h-full bg-black overflow-hidden select-none"
    >
      <canvas
        ref={canvasRef}
        className="bw-organic-canvas w-full h-full block scale-[1.28] blur-[14px]"
      />
    </div>
  );
}

export function AiImageGeneratorModal({
  open,
  purpose = 'chat',
  initialPrompt = '',
  initialStyle = 'none',
  initialImages,
  onStateChange,
  onClose,
  onSelectGeneratedImage,
}: AiImageGeneratorModalProps) {
  const {t} = useLanguage();
  useEffect(() => {
    for (const style of STYLES) {
      if (style.imageSrc) {
        preloadImageUrl(style.imageSrc);
      }
    }
  }, []);

  const [prompt, setPrompt] = useState(initialPrompt);
  const [selectedStyle, setSelectedStyle] = useState<StyleId>(initialStyle);
  const [isGenerating, setIsGenerating] = useState(false);
  const [imageSlots, setImageSlots] = useState<(string | null)[]>(
    initialImages && initialImages.some((i) => Boolean(i))
      ? initialImages.slice(0, SLOT_INDICES.length)
      : [null, null]
  );
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [zoomedIndex, setZoomedIndex] = useState<number | null>(null);
  const [zoomDirection, setZoomDirection] = useState<-1 | 1>(1);
  const [error, setError] = useState<string | null>(null);
  const [isSubmittingSelection, setIsSubmittingSelection] = useState(false);

  const preserveStateOnCloseRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const promptInputRef = useRef<HTMLTextAreaElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) {
      return;
    }
    onStateChange?.(prompt, selectedStyle, imageSlots);
  }, [open, prompt, selectedStyle, imageSlots, onStateChange]);

  const abortActiveStream = useCallback(() => {
    if (readerRef.current) {
      const r = readerRef.current;
      readerRef.current = null;
      void r.cancel().catch(() => {});
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, []);

  const resetAllState = useCallback(() => {
    abortActiveStream();
    setPrompt('');
    setSelectedStyle('none');
    setIsGenerating(false);
    setImageSlots([null, null]);
    setSelectedIndex(null);
    setZoomedIndex(null);
    setError(null);
    setIsSubmittingSelection(false);
  }, [abortActiveStream]);

  useEffect(() => {
    if (!open) {
      abortActiveStream();
      setIsGenerating(false);
      setZoomedIndex(null);
      setError(null);
      setIsSubmittingSelection(false);
      if (!preserveStateOnCloseRef.current) {
        resetAllState();
      }
      return;
    }
    if (preserveStateOnCloseRef.current) {
      preserveStateOnCloseRef.current = false;
      setPrompt(initialPrompt);
      setSelectedStyle(initialStyle);
      setImageSlots(
        initialImages && initialImages.some((i) => Boolean(i))
          ? initialImages.slice(0, SLOT_INDICES.length)
          : [null, null],
      );
    }
    const timer = window.setTimeout(() => {
      promptInputRef.current?.focus();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [open, resetAllState, abortActiveStream]);

  const handleClose = useCallback(() => {
    preserveStateOnCloseRef.current = false;
    resetAllState();
    onStateChange?.('', 'none', [null, null]);
    onCloseRef.current();
  }, [resetAllState, onStateChange]);

  const readyIndices = SLOT_INDICES.filter((idx) => Boolean(imageSlots[idx]));

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (zoomedIndex !== null) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setZoomedIndex(null);
        } else if (e.key === 'ArrowLeft' && readyIndices.length > 1) {
          e.preventDefault();
          const pos = readyIndices.indexOf(zoomedIndex as 0 | 1);
          const prevPos = (pos - 1 + readyIndices.length) % readyIndices.length;
          setZoomDirection(-1);
          setZoomedIndex(readyIndices[prevPos]);
        } else if (e.key === 'ArrowRight' && readyIndices.length > 1) {
          e.preventDefault();
          const pos = readyIndices.indexOf(zoomedIndex as 0 | 1);
          const nextPos = (pos + 1) % readyIndices.length;
          setZoomDirection(1);
          setZoomedIndex(readyIndices[nextPos]);
        }
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, zoomedIndex, readyIndices, handleClose]);

  const assignSlotImage = useCallback((index: number, url: string) => {
    setImageSlots((prev) => {
      const next = [...prev];
      if (index >= 0 && index < SLOT_INDICES.length && !next[index]) {
        next[index] = url;
        return next;
      }
      const firstEmpty = next.findIndex((item) => item === null);
      if (firstEmpty !== -1) {
        next[firstEmpty] = url;
      }
      return next;
    });
  }, []);

  const startGeneration = useCallback(
    async (promptText: string, styleId: StyleId) => {
      const trimmed = promptText.trim();
      if (!trimmed || isGenerating) {
        return;
      }

      abortActiveStream();

      const controller = new AbortController();
      abortControllerRef.current = controller;

      setError(null);
      setIsGenerating(true);
      setImageSlots([null, null]);
      setSelectedIndex(null);
      setZoomedIndex(null);

      try {
        const authToken = getInMemoryAuthToken();
        const res = await fetch('/api/ai/generate-images', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
            ...(authToken ? {Authorization: `Bearer ${authToken}`} : {}),
            Accept: 'application/x-ndjson, application/json',
          },
          signal: controller.signal,
          body: JSON.stringify({
            prompt: trimmed,
            style: styleId,
            stream: true,
          }),
        });

        if (controller.signal.aborted) {
          return;
        }

        const contentType = (res.headers.get('content-type') || '').toLowerCase();

        if (!res.ok) {
          let errData: {error?: string} = {};
          try {
            errData = (await res.json()) as {error?: string};
          } catch {
            // Non-JSON response
          }
          throw new Error(
            translateServerMessage(
              errData.error,
              'Failed to generate images.',
            ) || tr('Genereren van afbeeldingen mislukt.', 'Failed to generate images.'),
          );
        }

        if (contentType.includes('application/x-ndjson') && res.body) {
          const reader = res.body.getReader();
          readerRef.current = reader;
          const decoder = new TextDecoder();
          let buffer = '';
          let receivedCount = 0;

          const processLine = (rawLine: string) => {
            if (controller.signal.aborted) {
              return;
            }
            const line = rawLine.trim();
            if (!line) {
              return;
            }
            const parsed = JSON.parse(line) as {
              type?: string;
              index?: number;
              imageUrl?: string;
              error?: string;
            };
            if (parsed.type === 'image' && typeof parsed.imageUrl === 'string') {
              const targetIdx =
                typeof parsed.index === 'number' ? parsed.index : receivedCount;
              assignSlotImage(targetIdx, parsed.imageUrl);
              receivedCount += 1;
            } else if (parsed.type === 'error') {
              throw new Error(
                translateServerMessage(
                  parsed.error,
                  'Failed to generate images.',
                ) || tr('Genereren van afbeeldingen mislukt.', 'Failed to generate images.'),
              );
            }
          };

          while (true) {
            if (controller.signal.aborted) {
              break;
            }
            const {value, done} = await reader.read();
            if (done || controller.signal.aborted) {
              break;
            }
            buffer += decoder.decode(value, {stream: true});
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';
            for (const line of lines) {
              processLine(line);
            }
          }

          if (!controller.signal.aborted && buffer.trim()) {
            processLine(buffer);
          }

          if (!controller.signal.aborted && receivedCount === 0) {
            throw new Error(tr('Genereren van afbeeldingen mislukt.', 'Failed to generate images.'));
          }
        } else {
          const data = (await res.json()) as {imageUrls?: string[]; error?: string};
          if (controller.signal.aborted) {
            return;
          }
          if (!Array.isArray(data.imageUrls) || data.imageUrls.length === 0) {
            throw new Error(
              translateServerMessage(data.error, 'Failed to generate images.') ||
                tr('Genereren van afbeeldingen mislukt.', 'Failed to generate images.'),
            );
          }
          data.imageUrls.slice(0, SLOT_INDICES.length).forEach((url, idx) => {
            assignSlotImage(idx, url);
          });
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        setError(
          err instanceof Error
            ? translateServerMessage(err.message, 'Generation failed. Please try again.')
            : tr('Genereren mislukt. Probeer het opnieuw.', 'Generation failed. Please try again.'),
        );
      } finally {
        readerRef.current = null;
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          setIsGenerating(false);
        }
      }
    },
    [isGenerating, abortActiveStream, assignSlotImage],
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isGenerating) {
      return;
    }
    void startGeneration(prompt, selectedStyle);
  };

  const handleCancelGeneration = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    abortActiveStream();
    setIsGenerating(false);
  };

  const handleSelectImage = async (index: number) => {
    const dataUrl = imageSlots[index];
    if (!dataUrl || isSubmittingSelection) {
      return;
    }
    setIsSubmittingSelection(true);
    setError(null);
    try {
      const file = await dataUrlToFile(dataUrl, `ai-generated-${Date.now()}.png`);
      if (purpose === 'sticker') {
        preserveStateOnCloseRef.current = true;
        onStateChange?.(prompt, selectedStyle, imageSlots);
        abortActiveStream();
        setIsGenerating(false);
        setZoomedIndex(null);
        setError(null);
        setIsSubmittingSelection(false);
        onSelectGeneratedImage(file, prompt.trim());
        onCloseRef.current();
        return;
      }
      onSelectGeneratedImage(file, prompt.trim());
      handleClose();
    } catch {
      setError(tr('Kon geselecteerde afbeelding niet verwerken.', 'Could not process the selected image.'));
      setIsSubmittingSelection(false);
    }
  };

  const hasAnyImage = readyIndices.length > 0;
  const modalTitle =
    purpose === 'background'
      ? t('Achtergrond genereren met AI', 'Generate background with AI')
      : t('Foto genereren met AI', 'Generate image with AI');
  const primaryActionLabel =
    purpose === 'sticker'
      ? t('Gebruiken als sticker', 'Use as sticker')
      : purpose === 'background'
        ? t('Gebruiken als achtergrond', 'Use as background')
        : t('Foto gebruiken', 'Use image');

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="ai-generator-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t('Foto genereren met AI', 'Generate image with AI')}
          initial={{opacity: 0}}
          animate={{opacity: 1}}
          exit={{opacity: 0}}
          transition={TRANSITION_BACKDROP}
          onClick={handleClose}
          className="fixed inset-0 z-50 bg-black sm:bg-black/85 sm:backdrop-blur-sm flex items-center justify-center p-0 sm:p-5"
        >
          <motion.div
            initial={{opacity: 0, scale: 0.96, y: 12}}
            animate={{opacity: 1, scale: 1, y: 0}}
            exit={{opacity: 0, scale: 0.98, y: 8}}
            transition={TRANSITION_STUDIO_APERTURE}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full h-dvh sm:h-auto sm:max-w-xl rounded-none sm:rounded-3xl border-0 sm:border sm:border-neutral-800 bg-black sm:bg-neutral-950 shadow-none sm:shadow-2xl flex flex-col overflow-hidden sm:max-h-[92dvh]"
          >
            {/* Header */}
            <header className="flex items-center justify-between gap-3 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 sm:px-6 sm:py-4 border-b border-neutral-900 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4 text-white" />
                </div>
                <h2 className="text-base sm:text-lg font-bold tracking-tight text-white truncate">
                  {modalTitle}
                </h2>
              </div>

              <button
                type="button"
                onClick={handleClose}
                aria-label={t('Sluiten', 'Close')}
                className="w-11 h-11 sm:w-9 sm:h-9 rounded-full bg-neutral-900 hover:bg-neutral-800 text-neutral-300 hover:text-white flex items-center justify-center transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-2"
              >
                <X className="w-5 h-5 sm:w-4 sm:h-4" />
              </button>
            </header>

            {/* Single vertical flow: Prompt -> 6 circular styles -> 2-image Grid */}
            <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5 flex flex-col gap-5 no-scrollbar">
              {/* 1. Prompt Input & Primary Generate/Cancel Action */}
              <div className="flex flex-col gap-2.5 shrink-0">
                <form id="ai-generator-form" onSubmit={handleSubmit}>
                  <div className="relative">
                    <textarea
                      id="ai-prompt-textarea"
                      ref={promptInputRef}
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value.slice(0, MAX_PROMPT_LENGTH))}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !isGenerating) {
                          e.preventDefault();
                          void startGeneration(prompt, selectedStyle);
                        }
                      }}
                      placeholder={
                        purpose === 'background'
                          ? t(
                              'Beschrijf je achtergrond, bijv. modern kantoor of bergmeer...',
                              'Describe your background, e.g. modern office or mountain lake...',
                            )
                          : t('Beschrijf wat je wilt genereren...', 'Describe what you want to generate...')
                      }
                      aria-label={t('Beschrijving', 'Description')}
                      rows={2}
                      disabled={isGenerating}
                      className="w-full rounded-2xl bg-neutral-900/90 border border-neutral-800 focus:border-white px-4 py-3 pr-10 text-sm text-white placeholder-neutral-500 focus:outline-none transition-colors resize-none leading-relaxed disabled:opacity-60"
                    />
                    {prompt.length > 0 && !isGenerating && (
                      <button
                        type="button"
                        onClick={() => {
                          setPrompt('');
                          promptInputRef.current?.focus();
                        }}
                        aria-label={t('Tekst wissen', 'Clear text')}
                        className="absolute top-2.5 right-2.5 w-7 h-7 rounded-full bg-neutral-800 hover:bg-neutral-700 text-neutral-300 hover:text-white flex items-center justify-center transition-colors"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </form>

                <AnimatePresence mode="wait" initial={false}>
                  {isGenerating ? (
                    <motion.button
                      key="btn-cancel-generation"
                      type="button"
                      onClick={handleCancelGeneration}
                      initial={{opacity: 0, y: 3}}
                      animate={{opacity: 1, y: 0}}
                      exit={{opacity: 0, y: -3}}
                      transition={TRANSITION_MICRO_CONTROL}
                      className="w-full min-h-[46px] rounded-full bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-2"
                    >
                      <X className="w-4 h-4" />
                      <span>{t('Annuleren', 'Cancel')}</span>
                    </motion.button>
                  ) : (
                    <motion.button
                      key="btn-submit-generation"
                      type="submit"
                      form="ai-generator-form"
                      disabled={!prompt.trim()}
                      initial={{opacity: 0, y: 3}}
                      animate={{opacity: 1, y: 0}}
                      exit={{opacity: 0, y: -3}}
                      transition={TRANSITION_MICRO_CONTROL}
                      className="w-full min-h-[46px] rounded-full bg-white hover:bg-neutral-200 text-black text-sm font-semibold transition-colors disabled:opacity-35 flex items-center justify-center gap-2 focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-2"
                    >
                      {hasAnyImage ? (
                        <RotateCcw className="w-4 h-4" />
                      ) : (
                        <Sparkles className="w-4 h-4" />
                      )}
                      <span>
                        {hasAnyImage
                          ? t('Opnieuw genereren', 'Regenerate')
                          : t('Genereer 2 foto\u2019s', 'Generate 2 images')}
                      </span>
                    </motion.button>
                  )}
                </AnimatePresence>
              </div>

              {/* 2. Row of 6 style circles with style name below each circle */}
              <div className="grid grid-cols-6 gap-1.5 sm:gap-3 shrink-0" role="radiogroup" aria-label={t('Stijl kiezen', 'Choose style')}>
                {STYLES.map((style) => {
                  const isActive = selectedStyle === style.id;
                  const styleLabel = t(style.label, style.labelEn);
                  return (
                    <button
                      key={style.id}
                      type="button"
                      role="radio"
                      aria-checked={isActive}
                      disabled={isGenerating}
                      onClick={() => setSelectedStyle(style.id)}
                      className="group flex flex-col items-center gap-1.5 disabled:opacity-55 focus-visible:outline-none"
                    >
                      <span
                        className={`relative w-12 h-12 sm:w-14 sm:h-14 rounded-full overflow-hidden flex items-center justify-center transition-all bg-neutral-900 ${
                          isActive
                            ? 'ring-2 ring-white ring-offset-2 ring-offset-black sm:ring-offset-neutral-950 scale-[1.04]'
                            : 'ring-1 ring-neutral-800 group-hover:ring-neutral-500 opacity-80 group-hover:opacity-100'
                        }`}
                      >
                        {style.imageSrc ? (
                          <img
                            src={style.imageSrc}
                            alt={styleLabel}
                            className="w-full h-full object-cover"
                            draggable={false}
                          />
                        ) : (
                          <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-full border-2 border-white flex items-center justify-center">
                            <X className="w-4 h-4 text-white stroke-[2.25]" />
                          </span>
                        )}
                      </span>
                      <span
                        className={`text-[10px] sm:text-[11px] leading-tight text-center transition-colors break-words w-full ${
                          isActive ? 'text-white font-semibold' : 'text-neutral-400 font-medium group-hover:text-neutral-200'
                        }`}
                      >
                        {styleLabel}
                      </span>
                    </button>
                  );
                })}
              </div>

              <AnimatePresence>
                {error && (
                  <motion.p
                    key="ai-generator-error"
                    role="alert"
                    initial={{opacity: 0, y: -4}}
                    animate={{opacity: 1, y: 0}}
                    exit={{opacity: 0, y: -4}}
                    transition={TRANSITION_MICRO_CONTROL}
                    className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-3.5 py-2.5 shrink-0"
                  >
                    {error}
                  </motion.p>
                )}
              </AnimatePresence>

              {/* 3. Side-by-side grid of 2 generated photos */}
              <div className="grid grid-cols-2 gap-3 shrink-0">
                {SLOT_INDICES.map((slot) => {
                  const imgUrl = imageSlots[slot];
                  const isSelected = selectedIndex === slot && Boolean(imgUrl);

                  return (
                    <div
                      key={slot}
                      className={`relative aspect-square rounded-2xl overflow-hidden border-2 transition-all group ${
                        isSelected
                          ? 'border-white ring-2 ring-white/25'
                          : imgUrl
                            ? 'border-neutral-800 hover:border-neutral-600'
                            : 'border-neutral-900 bg-neutral-950'
                      }`}
                    >
                      {imgUrl ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setSelectedIndex(slot)}
                            onDoubleClick={() => void handleSelectImage(slot)}
                            aria-pressed={isSelected}
                            aria-label={t(`Variatie ${slot + 1} selecteren`, `Select variation ${slot + 1}`)}
                            className="w-full h-full block text-left focus-visible:outline-none"
                          >
                            <motion.img
                              initial={{opacity: 0, scale: 1.03}}
                              animate={{opacity: 1, scale: 1}}
                              transition={TRANSITION_STUDIO_APERTURE}
                              src={imgUrl}
                              alt={t(`Variatie ${slot + 1}`, `Variation ${slot + 1}`)}
                              className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                            />
                          </button>

                          <div className="absolute top-2 right-2 flex items-center gap-1.5">
                            <AnimatePresence>
                              {isSelected && (
                                <motion.span
                                  aria-hidden="true"
                                  initial={{opacity: 0, scale: 0.8}}
                                  animate={{opacity: 1, scale: 1}}
                                  exit={{opacity: 0, scale: 0.8}}
                                  transition={TRANSITION_MICRO_CONTROL}
                                  className="w-8 h-8 rounded-full bg-white text-black flex items-center justify-center shadow-lg"
                                >
                                  <Check className="w-4 h-4 stroke-[2.5]" />
                                </motion.span>
                              )}
                            </AnimatePresence>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedIndex(slot);
                                setZoomDirection(1);
                                setZoomedIndex(slot);
                              }}
                              aria-label={t(`Variatie ${slot + 1} vergroten`, `Enlarge variation ${slot + 1}`)}
                              className="w-9 h-9 sm:w-8 sm:h-8 rounded-full bg-black/70 hover:bg-black border border-white/15 text-white flex items-center justify-center transition-colors"
                            >
                              <Maximize2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      ) : isGenerating ? (
                        <MorphingBwPlaceholder slot={slot} />
                      ) : (
                        <div className="w-full h-full bg-neutral-900/35 flex items-center justify-center">
                          <ImageIcon className="w-5 h-5 text-neutral-800" />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Footer CTA when at least 1 generated photo is visible */}
            <AnimatePresence>
              {hasAnyImage && (
                <motion.div
                  key="ai-generator-footer-cta"
                  initial={{opacity: 0, y: 12}}
                  animate={{opacity: 1, y: 0}}
                  exit={{opacity: 0, y: 10}}
                  transition={TRANSITION_VIEW_CROSSFADE}
                  className="px-4 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4 border-t border-neutral-900 bg-black sm:bg-neutral-950 shrink-0"
                >
                  <button
                    type="button"
                    disabled={selectedIndex === null || !imageSlots[selectedIndex] || isSubmittingSelection}
                    onClick={() => {
                      if (selectedIndex !== null) {
                        void handleSelectImage(selectedIndex);
                      }
                    }}
                    className="w-full min-h-[48px] rounded-full bg-white hover:bg-neutral-200 text-black text-sm font-semibold transition-colors disabled:opacity-35 flex items-center justify-center gap-2 focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-2"
                  >
                    <Check className="w-4 h-4" />
                    <span>
                      {isSubmittingSelection
                        ? t('Bezig...', 'Working...')
                        : selectedIndex === null
                          ? t('Kies eerst een foto', 'Choose an image first')
                          : primaryActionLabel}
                    </span>
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Full-image Lightbox overlay inside modal */}
            <AnimatePresence>
              {zoomedIndex !== null && imageSlots[zoomedIndex] && (
                <motion.div
                  key="ai-zoom-overlay"
                  initial={{opacity: 0}}
                  animate={{opacity: 1}}
                  exit={{opacity: 0}}
                  transition={TRANSITION_BACKDROP}
                  onClick={() => setZoomedIndex(null)}
                  className="absolute inset-0 z-20 bg-black/95 backdrop-blur-md flex flex-col"
                >
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="flex items-center justify-between gap-3 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 sm:px-6 sm:py-4 border-b border-neutral-900 shrink-0"
                  >
                    <span className="text-sm font-semibold text-white">
                      {t(`Variatie ${zoomedIndex + 1}`, `Variation ${zoomedIndex + 1}`)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setZoomedIndex(null)}
                      aria-label={t('Voorbeeld sluiten', 'Close preview')}
                      className="w-10 h-10 sm:w-9 sm:h-9 rounded-full bg-neutral-900 hover:bg-neutral-800 text-white flex items-center justify-center transition-colors"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="relative flex-1 min-h-0 flex items-center justify-center p-4 sm:p-6"
                  >
                    {readyIndices.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const pos = readyIndices.indexOf(zoomedIndex as 0 | 1);
                          const prevPos = (pos - 1 + readyIndices.length) % readyIndices.length;
                          setZoomDirection(-1);
                          setZoomedIndex(readyIndices[prevPos]);
                        }}
                        aria-label={t('Vorige variatie', 'Previous variation')}
                        className="absolute left-3 sm:left-5 z-10 w-11 h-11 rounded-full bg-black/75 hover:bg-neutral-900 border border-neutral-800 text-white flex items-center justify-center transition-colors"
                      >
                        <ChevronLeft className="w-5 h-5" />
                      </button>
                    )}

                    <AnimatePresence mode="wait" initial={false} custom={zoomDirection}>
                      <motion.img
                        key={`zoom-${zoomedIndex}`}
                        custom={zoomDirection}
                        initial={{opacity: 0, x: zoomDirection * 24, scale: 0.985}}
                        animate={{opacity: 1, x: 0, scale: 1}}
                        exit={{opacity: 0, x: zoomDirection * -20, scale: 0.99}}
                        transition={TRANSITION_LIGHTBOX_FRAME}
                        src={imageSlots[zoomedIndex]!}
                        alt={t(`Variatie ${zoomedIndex + 1} groot voorbeeld`, `Variation ${zoomedIndex + 1} large preview`)}
                        className="max-w-full max-h-full rounded-2xl object-contain border border-neutral-800"
                      />
                    </AnimatePresence>

                    {readyIndices.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const pos = readyIndices.indexOf(zoomedIndex as 0 | 1);
                          const nextPos = (pos + 1) % readyIndices.length;
                          setZoomDirection(1);
                          setZoomedIndex(readyIndices[nextPos]);
                        }}
                        aria-label={t('Volgende variatie', 'Next variation')}
                        className="absolute right-3 sm:right-5 z-10 w-11 h-11 rounded-full bg-black/75 hover:bg-neutral-900 border border-neutral-800 text-white flex items-center justify-center transition-colors"
                      >
                        <ChevronRight className="w-5 h-5" />
                      </button>
                    )}
                  </div>

                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="px-4 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4 border-t border-neutral-900 flex items-center gap-2.5 shrink-0"
                  >
                    <button
                      type="button"
                      onClick={() => setZoomedIndex(null)}
                      className="min-h-[48px] px-5 rounded-full bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-white text-sm font-medium transition-colors"
                    >
                      {t('Terug', 'Back')}
                    </button>
                    <button
                      type="button"
                      disabled={isSubmittingSelection}
                      onClick={() => void handleSelectImage(zoomedIndex)}
                      className="flex-1 min-h-[48px] rounded-full bg-white hover:bg-neutral-200 text-black text-sm font-semibold transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
                    >
                      <Check className="w-4 h-4" />
                      <span>{isSubmittingSelection ? t('Bezig...', 'Working...') : primaryActionLabel}</span>
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
