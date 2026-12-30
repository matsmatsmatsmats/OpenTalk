import {
  ArrowLeft,
  Camera,
  Check,
  ImagePlus,
  Loader2,
  Scissors,
  Search,
  Send,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {tr, useLanguage} from '../i18n/index.tsx';
import {
  TRANSITION_BACKDROP,
  TRANSITION_MICRO_CONTROL,
  TRANSITION_STUDIO_APERTURE,
} from '../utils/motionPresets.ts';
import {
  canvasToStickerFile,
  type PreparedStickerSource,
  prepareStickerSource,
  renderStickerToCanvas,
} from '../utils/stickerSegmenter.ts';
import {preloadU2NetpCutout} from '../utils/u2netpCutout.ts';

interface StickerMakerModalProps {
  open: boolean;
  initialFile?: File | null;
  stickerOrigin?: 'ai' | 'upload' | 'camera' | 'chat';
  onClose: () => void;
  onRequestCameraCapture?: () => void;
  onRequestAiGenerate?: () => void;
  onRequestBackToAiGenerator?: () => void;
  onSaveSticker: (file: File, name?: string) => Promise<{ok: boolean; error?: string}>;
  onSaveAndSendSticker: (file: File, name?: string) => Promise<{ok: boolean; error?: string}>;
}

const PREVIEW_CHECKER_STYLE = {
  backgroundColor: '#121212',
  backgroundImage:
    'linear-gradient(45deg, #1e1e1e 25%, transparent 25%), linear-gradient(-45deg, #1e1e1e 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1e1e1e 75%), linear-gradient(-45deg, transparent 75%, #1e1e1e 75%)',
  backgroundSize: '20px 20px',
  backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
};

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif|svg|ico|jfif)$/i;

function isAcceptedImageFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/')) {
    return true;
  }
  return IMAGE_EXT_RE.test(file.name);
}

export function StickerMakerModal({
  open,
  initialFile = null,
  stickerOrigin = 'upload',
  onClose,
  onRequestCameraCapture,
  onRequestAiGenerate,
  onRequestBackToAiGenerator,
  onSaveSticker,
  onSaveAndSendSticker,
}: StickerMakerModalProps) {
  const {t} = useLanguage();
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [prepared, setPrepared] = useState<PreparedStickerSource | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removeBackground, setRemoveBackground] = useState(true);
  const [whiteOutline, setWhiteOutline] = useState(false);
  const [threshold, setThreshold] = useState(0.5);
  const [isDragOver, setIsDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const onCloseRef = useRef(onClose);
  const isSavingRef = useRef(isSaving);
  const wasOpenRef = useRef(false);
  const prevInitialFileRef = useRef<File | null>(null);
  onCloseRef.current = onClose;
  isSavingRef.current = isSaving;

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      prevInitialFileRef.current = null;
      setSourceFile(null);
      setPrepared(null);
      setIsProcessing(false);
      setIsSaving(false);
      setError(null);
      setRemoveBackground(true);
      setWhiteOutline(false);
      setThreshold(0.5);
      setIsDragOver(false);
      return;
    }

    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      preloadU2NetpCutout();
      prevInitialFileRef.current = initialFile;
      if (initialFile) {
        setPrepared(null);
        setIsProcessing(true);
        setSourceFile(initialFile);
      }
    } else if (initialFile && initialFile !== prevInitialFileRef.current) {
      prevInitialFileRef.current = initialFile;
      setPrepared(null);
      setIsProcessing(true);
      setSourceFile(initialFile);
    }
  }, [open, initialFile]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSavingRef.current) {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  const selectImageFile = useCallback((file: File) => {
    if (!isAcceptedImageFile(file)) {
      setError(tr('Kies een geldige afbeelding (JPG, PNG, WEBP of GIF).', 'Choose a valid image (JPG, PNG, WEBP, or GIF).'));
      return;
    }
    setError(null);
    setPrepared(null);
    setIsProcessing(true);
    setSourceFile(file);
  }, []);

  useEffect(() => {
    if (!open || !sourceFile) {
      return;
    }

    let cancelled = false;
    setIsProcessing(true);
    setError(null);
    setPrepared(null);

    let raf1 = 0;
    let raf2 = 0;
    let timerId = 0;

    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        timerId = window.setTimeout(() => {
          if (cancelled) {
            return;
          }
          prepareStickerSource(sourceFile)
            .then((result) => {
              if (!cancelled) {
                setPrepared(result);
                if (!result.segmentationSupported) {
                  setRemoveBackground(false);
                }
              }
            })
            .catch((err) => {
              if (!cancelled) {
                setError(
                  err instanceof Error
                    ? err.message
                    : tr('Kon afbeelding niet voorbereiden als sticker.', 'Could not prepare image as a sticker.'),
                );
              }
            })
            .finally(() => {
              if (!cancelled) {
                setIsProcessing(false);
              }
            });
        }, 50);
      });
    });

    return () => {
      cancelled = true;
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      if (timerId) window.clearTimeout(timerId);
    };
  }, [open, sourceFile]);

  const setPreviewCanvasRef = useCallback(
    (node: HTMLCanvasElement | null) => {
      (previewCanvasRef as any).current = node;
      if (node && prepared) {
        const rendered = renderStickerToCanvas(prepared, {
          removeBackground: removeBackground && prepared.segmentationSupported,
          threshold,
          whiteOutline,
        });
        node.width = rendered.width;
        node.height = rendered.height;
        const ctx = node.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, node.width, node.height);
          ctx.drawImage(rendered, 0, 0);
        }
      }
    },
    [prepared, removeBackground, threshold, whiteOutline],
  );

  useEffect(() => {
    if (!open || !prepared) {
      return;
    }

    const preview = previewCanvasRef.current;
    if (!preview) {
      return;
    }

    const rendered = renderStickerToCanvas(prepared, {
      removeBackground: removeBackground && prepared.segmentationSupported,
      threshold,
      whiteOutline,
    });

    preview.width = rendered.width;
    preview.height = rendered.height;
    const ctx = preview.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, preview.width, preview.height);
      ctx.drawImage(rendered, 0, 0);
    }
  }, [open, prepared, removeBackground, threshold, whiteOutline]);

  const handleSave = async (andSend: boolean) => {
    if (!prepared || isSaving || isProcessing) {
      return;
    }
    setError(null);
    setIsSaving(true);
    try {
      const finalCanvas = renderStickerToCanvas(prepared, {
        removeBackground: removeBackground && prepared.segmentationSupported,
        threshold,
        whiteOutline,
      });
      const file = await canvasToStickerFile(finalCanvas);
      const res = andSend
        ? await onSaveAndSendSticker(file)
        : await onSaveSticker(file);
      if (!res.ok) {
        setError(res.error || tr('Sticker opslaan mislukt.', 'Failed to save sticker.'));
        return;
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Sticker opslaan mislukt.', 'Failed to save sticker.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleModalDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      selectImageFile(file);
    }
  };

  const handleModalPaste = (e: ReactClipboardEvent<HTMLDivElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          selectImageFile(file);
          return;
        }
      }
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="sticker-maker-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t('Sticker maken', 'Create sticker')}
          initial={{opacity: 0}}
          animate={{opacity: 1}}
          exit={{opacity: 0}}
          transition={TRANSITION_BACKDROP}
          onClick={() => {
            if (!isSaving) {
              onClose();
            }
          }}
          onDragOver={(e) => {
            if (e.dataTransfer?.types?.includes('Files')) {
              e.preventDefault();
            }
          }}
          onDrop={(e) => {
            if (e.dataTransfer?.types?.includes('Files')) {
              e.preventDefault();
            }
            setIsDragOver(false);
          }}
          className="fixed inset-0 z-50 bg-black sm:bg-black/85 sm:backdrop-blur-sm flex items-center justify-center p-0 sm:p-5"
        >
          <motion.div
            initial={{opacity: 0, scale: 0.975, y: 12}}
            animate={{opacity: 1, scale: 1, y: 0}}
            exit={{opacity: 0, scale: 0.98, y: 8}}
            transition={TRANSITION_STUDIO_APERTURE}
            onClick={(e) => e.stopPropagation()}
            onPaste={handleModalPaste}
            onDragOver={(e) => {
              if (!e.dataTransfer?.types?.includes('Files')) {
                return;
              }
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                setIsDragOver(false);
              }
            }}
            onDrop={handleModalDrop}
            className={`w-full h-dvh sm:h-auto sm:max-w-md rounded-none sm:rounded-3xl border-0 sm:border transition-colors ${
              isDragOver ? 'sm:border-white' : 'sm:border-neutral-800'
            } bg-black sm:bg-neutral-950 p-0 sm:p-6 shadow-none sm:shadow-2xl flex flex-col sm:gap-4 overflow-hidden sm:max-h-[92dvh] sm:overflow-y-auto no-scrollbar`}
          >
            <div className="flex items-center justify-between gap-3 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 border-b border-neutral-900 sm:border-0 sm:p-0 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                {sourceFile && (
                  <button
                    type="button"
                    onClick={() => {
                      if (stickerOrigin === 'ai' && onRequestBackToAiGenerator) {
                        onRequestBackToAiGenerator();
                        return;
                      }
                      setSourceFile(null);
                      setPrepared(null);
                      setError(null);
                      setIsProcessing(false);
                    }}
                    disabled={isSaving}
                    title={t('Andere foto kiezen', 'Choose another photo')}
                    aria-label={t('Terug naar fotokeuze', 'Back to photo picker')}
                    className="w-10 h-10 sm:w-8 sm:h-8 rounded-full bg-neutral-900 hover:bg-neutral-800 text-neutral-300 hover:text-white flex items-center justify-center transition-colors disabled:opacity-50 shrink-0"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                )}
                <h2 className="text-lg font-bold tracking-tight text-white truncate">{t('Sticker maken', 'Create sticker')}</h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={isSaving}
                aria-label={t('Sluiten', 'Close')}
                className="w-11 h-11 sm:w-9 sm:h-9 rounded-full bg-neutral-900 hover:bg-neutral-800 text-neutral-300 hover:text-white flex items-center justify-center transition-colors disabled:opacity-50 shrink-0"
              >
                <X className="w-5 h-5 sm:w-4 sm:h-4" />
              </button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  selectImageFile(file);
                }
                e.target.value = '';
              }}
              className="hidden"
            />

            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-5 sm:p-0 sm:overflow-visible flex flex-col gap-4">
              {!sourceFile ? (
                <div
                  key="sticker-step-picker"
                  className="flex-1 sm:flex-initial flex flex-col justify-center gap-3 py-1"
                >
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full min-h-[210px] sm:min-h-[150px] rounded-2xl border border-dashed border-neutral-700 hover:border-white bg-neutral-900/50 hover:bg-neutral-900 text-white transition-colors flex flex-col items-center justify-center gap-2.5 p-6 text-center"
                  >
                    <div className="w-12 h-12 rounded-2xl bg-neutral-900 border border-neutral-800 flex items-center justify-center">
                      <ImagePlus className="w-6 h-6 text-white" />
                    </div>
                    <div className="space-y-1">
                      <span className="block text-sm font-semibold">
                        {t('Kies of sleep een afbeelding hierheen', 'Choose or drag an image here')}
                      </span>
                      <span className="block text-xs text-neutral-400">
                        {t('Je kunt ook plakken met Ctrl+V', 'You can also paste with Ctrl+V')}
                      </span>
                    </div>
                  </button>

                  {onRequestCameraCapture && (
                    <button
                      type="button"
                      onClick={onRequestCameraCapture}
                      className="w-full min-h-[50px] sm:min-h-[46px] rounded-2xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-white text-sm font-medium transition-colors flex items-center justify-center gap-2.5"
                    >
                      <Camera className="w-4 h-4" />
                      <span>{t('Foto maken met camera', 'Take photo with camera')}</span>
                    </button>
                  )}

                  {onRequestAiGenerate && (
                    <button
                      type="button"
                      onClick={onRequestAiGenerate}
                      className="w-full min-h-[50px] sm:min-h-[46px] rounded-2xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-white text-sm font-medium transition-colors flex items-center justify-center gap-2.5"
                    >
                      <Sparkles className="w-4 h-4 text-white" />
                      <span>{t('Foto genereren met AI', 'Generate image with AI')}</span>
                    </button>
                  )}
                </div>
              ) : (
                <div
                  key="sticker-step-editor"
                  className="flex flex-col gap-3.5"
                >
                  <div
                    className="relative w-full aspect-square max-h-[340px] sm:max-h-[280px] mx-auto rounded-2xl border border-neutral-800 overflow-hidden flex items-center justify-center select-none"
                    style={PREVIEW_CHECKER_STYLE}
                  >
                    {isProcessing || (!prepared && !error) ? (
                      <div
                        role="status"
                        aria-live="polite"
                        className="flex flex-col items-center gap-2.5 rounded-2xl bg-black/80 border border-white/15 px-5 py-4 text-center shadow-xl backdrop-blur-sm"
                      >
                        <Loader2 className="w-7 h-7 text-white animate-spin" />
                        <span className="text-xs font-medium text-white">
                          {t('Achtergrond verwijderen...', 'Removing background...')}
                        </span>
                      </div>
                    ) : prepared ? (
                      <canvas
                        ref={setPreviewCanvasRef}
                        className="w-full h-full object-contain p-3"
                      />
                    ) : null}

                    <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (stickerOrigin === 'ai' && onRequestBackToAiGenerator) {
                            onRequestBackToAiGenerator();
                            return;
                          }
                          setSourceFile(null);
                          setPrepared(null);
                        }}
                        disabled={isProcessing || isSaving}
                        title={t('Terug naar fotokeuze', 'Back to photo picker')}
                        aria-label={t('Terug naar fotokeuze', 'Back to photo picker')}
                        className="h-10 px-3 sm:h-8 sm:px-2.5 rounded-full bg-black/75 hover:bg-black border border-neutral-800 text-neutral-200 hover:text-white text-xs sm:text-[11px] font-medium flex items-center gap-1.5 transition-colors disabled:opacity-40"
                      >
                        <ArrowLeft className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                        <span>{t('Terug', 'Back')}</span>
                      </button>
                    </div>

                    <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">

                      {onRequestAiGenerate && (
                        <button
                          type="button"
                          onClick={onRequestAiGenerate}
                          disabled={isProcessing || isSaving}
                          title={t('Nieuwe foto genereren met AI', 'Generate new image with AI')}
                          aria-label={t('Nieuwe foto genereren met AI', 'Generate new image with AI')}
                          className="w-10 h-10 sm:w-8 sm:h-8 rounded-full bg-black/75 hover:bg-black border border-neutral-800 text-white flex items-center justify-center transition-colors disabled:opacity-40"
                        >
                          <Sparkles className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-white" />
                        </button>
                      )}
                      {onRequestCameraCapture && (
                        <button
                          type="button"
                          onClick={onRequestCameraCapture}
                          disabled={isProcessing || isSaving}
                          title={t('Nieuwe foto met camera', 'New photo with camera')}
                          aria-label={t('Nieuwe foto met camera', 'New photo with camera')}
                          className="w-10 h-10 sm:w-8 sm:h-8 rounded-full bg-black/75 hover:bg-black border border-neutral-800 text-neutral-200 hover:text-white flex items-center justify-center transition-colors disabled:opacity-40"
                        >
                          <Camera className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isProcessing || isSaving}
                        title={t('Andere afbeelding kiezen', 'Choose another image')}
                        aria-label={t('Andere afbeelding kiezen', 'Choose another image')}
                        className="h-10 px-3 sm:h-8 sm:px-2.5 rounded-full bg-black/75 hover:bg-black border border-neutral-800 text-neutral-200 hover:text-white text-xs sm:text-[11px] font-medium flex items-center gap-1.5 transition-colors disabled:opacity-40"
                      >
                        <Upload className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                        <span>{t('Andere', 'Change')}</span>
                      </button>
                    </div>
                  </div>

                  {prepared && (
                    <div className="flex flex-col gap-3 rounded-2xl bg-neutral-900/70 border border-neutral-800/80 p-4 sm:p-3.5">
                      <div className="flex items-center justify-between gap-3 min-h-[32px] sm:min-h-0">
                        <span className="text-xs font-medium text-neutral-200 flex items-center gap-2">
                          <Scissors className="w-3.5 h-3.5 text-neutral-400" />
                          {t('Achtergrond verwijderen', 'Remove background')}
                        </span>
                        <button
                          type="button"
                          role="switch"
                          disabled={!prepared.segmentationSupported}
                          aria-checked={removeBackground && prepared.segmentationSupported}
                          onClick={() => setRemoveBackground((v) => !v)}
                          className={`w-11 h-6 sm:w-10 rounded-full p-0.5 transition-colors disabled:opacity-40 ${
                            removeBackground && prepared.segmentationSupported
                              ? 'bg-white'
                              : 'bg-neutral-700'
                          }`}
                        >
                          <span
                            className={`block w-5 h-5 rounded-full transition-transform ${
                              removeBackground && prepared.segmentationSupported
                                ? 'translate-x-5 sm:translate-x-4 bg-black'
                                : 'translate-x-0 bg-neutral-300'
                            }`}
                          />
                        </button>
                      </div>

                      {!prepared.segmentationSupported && (
                        <p className="text-[11px] text-neutral-400 leading-relaxed">
                          {t(
                            'Automatisch uitknippen is niet beschikbaar op dit apparaat; je kunt de sticker nog wel opslaan.',
                            'Automatic cutout is unavailable on this device; you can still save the sticker.',
                          )}
                        </p>
                      )}

                      {removeBackground && prepared.segmentationSupported && (
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center justify-between text-[11px] text-neutral-400">
                            <span>{t('Uitknip-drempel', 'Cutout threshold')}</span>
                            <span className="tabular-nums">{Math.round(threshold * 100)}%</span>
                          </div>
                          <input
                            type="range"
                            min={0.15}
                            max={0.85}
                            step={0.05}
                            value={threshold}
                            onChange={(e) => setThreshold(Number(e.target.value))}
                            className="w-full h-6 sm:h-auto accent-white cursor-pointer"
                          />
                        </div>
                      )}

                      <div className="pt-2 border-t border-neutral-800/80 flex items-center justify-between gap-3 min-h-[32px] sm:min-h-0">
                        <span className="text-xs font-medium text-neutral-200 flex items-center gap-2">
                          <Sparkles className="w-3.5 h-3.5 text-neutral-400" />
                          {t('Witte sticker-rand', 'White sticker border')}
                        </span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={whiteOutline}
                          onClick={() => setWhiteOutline((v) => !v)}
                          className={`w-11 h-6 sm:w-10 rounded-full p-0.5 transition-colors ${
                            whiteOutline ? 'bg-white' : 'bg-neutral-700'
                          }`}
                        >
                          <span
                            className={`block w-5 h-5 rounded-full transition-transform ${
                              whiteOutline
                                ? 'translate-x-5 sm:translate-x-4 bg-black'
                                : 'translate-x-0 bg-neutral-300'
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {error && (
                <motion.p
                  initial={{opacity: 0, y: 4}}
                  animate={{opacity: 1, y: 0}}
                  transition={TRANSITION_MICRO_CONTROL}
                  className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2"
                >
                  {error}
                </motion.p>
              )}
            </div>

            {sourceFile && (
              <div className="flex items-center gap-2.5 px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] border-t border-neutral-900 bg-black sm:bg-transparent sm:border-0 sm:p-0 sm:pt-1 shrink-0">
                <button
                  type="button"
                  disabled={isProcessing || isSaving || !prepared}
                  onClick={() => void handleSave(false)}
                  className="flex-1 min-h-[48px] sm:min-h-[46px] rounded-full bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-white text-sm font-medium transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSaving ? t('Opslaan...', 'Saving...') : t('Opslaan', 'Save')}</span>
                </button>
                <button
                  type="button"
                  disabled={isProcessing || isSaving || !prepared}
                  onClick={() => void handleSave(true)}
                  className="flex-1 min-h-[48px] sm:min-h-[46px] rounded-full bg-white hover:bg-neutral-200 text-black text-sm font-semibold transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
                >
                  <Send className="w-4 h-4" />
                  <span>{isSaving ? t('Bezig...', 'Sending...') : t('Versturen', 'Send')}</span>
                </button>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
