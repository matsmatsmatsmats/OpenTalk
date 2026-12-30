import {Camera, Trash2, Users, X} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {type ChangeEvent, type FormEvent, useEffect, useRef, useState} from 'react';
import {useLanguage} from '../i18n/index.tsx';
import type {ChatConversation} from '../types.ts';
import {optimizeMediaUrl, useDataSaver} from '../utils/dataSaver.ts';
import {
  TRANSITION_BACKDROP,
  TRANSITION_MICRO_CONTROL,
  TRANSITION_MODAL_DIALOG,
  TRANSITION_VIEW_CROSSFADE,
} from '../utils/motionPresets.ts';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

interface GroupSettingsModalProps {
  open: boolean;
  chat: ChatConversation | null;
  displayName: string;
  onClose: () => void;
  onUpdateName: (chatId: string, name: string) => Promise<{ok: boolean; error?: string}>;
  onUploadAvatar: (chatId: string, file: File) => Promise<{ok: boolean; error?: string}>;
  onRemoveAvatar: (chatId: string) => Promise<{ok: boolean; error?: string}>;
}

export function GroupSettingsModal({
  open,
  chat,
  displayName,
  onClose,
  onUpdateName,
  onUploadAvatar,
  onRemoveAvatar,
}: GroupSettingsModalProps) {
  const {t} = useLanguage();
  const [dataSaverEnabled] = useDataSaver();
  const effectiveAvatarUrl = chat?.avatarUrl
    ? optimizeMediaUrl(chat.avatarUrl, dataSaverEnabled)
    : undefined;
  const [draftName, setDraftName] = useState(displayName);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  const isBusyRef = useRef(isBusy);
  const backdropMouseDownRef = useRef(false);
  onCloseRef.current = onClose;
  isBusyRef.current = isBusy;

  useEffect(() => {
    setImgFailed(false);
  }, [effectiveAvatarUrl]);

  useEffect(() => {
    if (!open) {
      setError(null);
      setSavedNotice(null);
      setIsBusy(false);
      backdropMouseDownRef.current = false;
      return;
    }
    setDraftName(displayName);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusyRef.current) {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
    // Only reset draft when modal opens or switches chat
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, chat?.id]);

  const handleSaveName = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!chat || isBusy) {
      return;
    }
    const cleaned = draftName.replace(/\s+/g, ' ').trim();
    if (!cleaned) {
      setError(t('Voer een groepsnaam in.', 'Enter a group name.'));
      return;
    }
    setError(null);
    setSavedNotice(null);
    setIsBusy(true);
    try {
      const result = await onUpdateName(chat.id, cleaned);
      if (result.ok) {
        setSavedNotice(t('Groepsnaam opgeslagen.', 'Group name saved.'));
      } else {
        setError(result.error || t('Kon groepsnaam niet opslaan.', 'Could not save group name.'));
      }
    } catch {
      setError(t('Kon groepsnaam niet opslaan.', 'Could not save group name.'));
    } finally {
      setIsBusy(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !chat || isBusy) {
      return;
    }

    if (!ALLOWED_IMAGE_MIMES.has(file.type)) {
      setError(t('Alleen afbeeldingen (JPG, PNG, GIF, WEBP) zijn toegestaan.', 'Only images (JPG, PNG, GIF, WEBP) are allowed.'));
      return;
    }

    setError(null);
    setSavedNotice(null);
    setIsBusy(true);
    try {
      const result = await onUploadAvatar(chat.id, file);
      if (result.ok) {
        setSavedNotice(t('Groepsfoto aangepast.', 'Group photo updated.'));
      } else {
        setError(result.error || t('Uploaden van groepsfoto mislukt.', 'Failed to upload group photo.'));
      }
    } catch {
      setError(t('Uploaden van groepsfoto mislukt.', 'Failed to upload group photo.'));
    } finally {
      setIsBusy(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (!chat || isBusy || !chat.avatarUrl) {
      return;
    }
    setError(null);
    setSavedNotice(null);
    setIsBusy(true);
    try {
      const result = await onRemoveAvatar(chat.id);
      if (result.ok) {
        setSavedNotice(t('Groepsfoto verwijderd.', 'Group photo removed.'));
      } else {
        setError(result.error || t('Kon groepsfoto niet verwijderen.', 'Could not remove group photo.'));
      }
    } catch {
      setError(t('Kon groepsfoto niet verwijderen.', 'Could not remove group photo.'));
    } finally {
      setIsBusy(false);
    }
  };

  const showImage = Boolean(chat?.avatarUrl && !imgFailed);
  const canSaveName =
    Boolean(draftName.replace(/\s+/g, ' ').trim()) &&
    draftName.replace(/\s+/g, ' ').trim() !== displayName.trim() &&
    !isBusy;

  return (
    <AnimatePresence>
      {open && chat && (
        <motion.div
          key="group-settings-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="group-settings-title"
          initial={{opacity: 0}}
          animate={{opacity: 1}}
          exit={{opacity: 0}}
          transition={TRANSITION_BACKDROP}
          onMouseDown={(e) => {
            backdropMouseDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            const startedOnBackdrop = backdropMouseDownRef.current;
            backdropMouseDownRef.current = false;
            if (startedOnBackdrop && e.target === e.currentTarget && !isBusy) {
              onClose();
            }
          }}
          className="fixed inset-0 z-50 bg-black sm:bg-black/80 sm:backdrop-blur-md flex items-center justify-center p-0 sm:p-6"
        >
          <motion.div
            onClick={(e) => e.stopPropagation()}
            initial={{opacity: 0, scale: 0.96, y: 12}}
            animate={{opacity: 1, scale: 1, y: 0}}
            exit={{opacity: 0, scale: 0.97, y: 8}}
            transition={TRANSITION_MODAL_DIALOG}
            className="relative w-full h-dvh sm:h-auto sm:max-w-md sm:max-h-[90vh] overflow-hidden sm:overflow-y-auto rounded-none sm:rounded-3xl border-0 sm:border border-neutral-800 bg-black sm:bg-neutral-950 p-0 sm:p-9 shadow-none sm:shadow-2xl flex flex-col items-center text-center"
          >
            <div className="flex sm:hidden w-full items-center justify-between gap-3 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 border-b border-neutral-900 shrink-0">
              <span className="text-base font-bold tracking-tight text-white truncate">
                {t('Groepsinstellingen', 'Group settings')}
              </span>
              <button
                type="button"
                onClick={onClose}
                disabled={isBusy}
                aria-label={t('Sluiten', 'Close')}
                className="w-11 h-11 rounded-full bg-neutral-900 text-neutral-300 hover:text-white hover:bg-neutral-800 flex items-center justify-center transition-colors shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              disabled={isBusy}
              aria-label={t('Sluiten', 'Close')}
              className="hidden sm:flex absolute top-5 right-5 p-2 rounded-xl text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="w-full flex-1 min-h-0 overflow-y-auto px-5 pt-6 pb-[max(2rem,env(safe-area-inset-bottom))] sm:p-0 sm:overflow-visible flex flex-col items-center">
              <div className="w-[128px] h-[36px] overflow-hidden mb-2 flex items-center justify-center select-none pointer-events-none shrink-0">
                <img
                  src="/assets/aistudio/logo-optimized.jpg"
                  alt="Opentalk"
                  draggable={false}
                  loading="eager"
                  decoding="sync"
                  className="w-full h-full object-contain object-center contrast-110 mix-blend-screen select-none"
                />
              </div>
              <h2
                id="group-settings-title"
                className="text-2xl sm:text-3xl font-bold tracking-tight text-white mb-6 max-w-full truncate"
              >
                {displayName}
              </h2>

              <div className="relative w-24 h-24 rounded-full overflow-hidden mb-5 bg-neutral-800 border border-neutral-700/80 flex items-center justify-center shrink-0">
                <AnimatePresence mode="wait" initial={false}>
                  {showImage ? (
                    <motion.img
                      key={effectiveAvatarUrl}
                      initial={{opacity: 0, scale: 1.04}}
                      animate={{opacity: 1, scale: 1}}
                      exit={{opacity: 0}}
                      transition={TRANSITION_VIEW_CROSSFADE}
                      src={effectiveAvatarUrl}
                      alt={displayName}
                      onError={() => setImgFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <motion.div
                      key="group-avatar-placeholder"
                      initial={{opacity: 0}}
                      animate={{opacity: 1}}
                      exit={{opacity: 0}}
                      transition={TRANSITION_VIEW_CROSSFADE}
                    >
                      <Users className="w-9 h-9 text-white" />
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp"
                onChange={handleFileChange}
                className="hidden"
              />

              <div className="w-full flex flex-col gap-2.5 mb-6">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isBusy}
                  className="w-full min-h-[48px] rounded-2xl bg-neutral-900 border border-neutral-800 text-white text-sm font-semibold hover:bg-neutral-800 disabled:opacity-50 transition-colors duration-150 flex items-center justify-center gap-2"
                >
                  <Camera className="w-4 h-4" />
                  <span>{isBusy ? t('Bezig...', 'Working...') : t('Groepsfoto aanpassen', 'Change group photo')}</span>
                </button>

                <AnimatePresence>
                  {chat.avatarUrl && (
                    <motion.button
                      key="remove-group-avatar"
                      type="button"
                      onClick={handleRemoveAvatar}
                      disabled={isBusy}
                      initial={{opacity: 0, y: -4}}
                      animate={{opacity: 1, y: 0}}
                      exit={{opacity: 0, y: -4}}
                      transition={TRANSITION_MICRO_CONTROL}
                      className="w-full min-h-[44px] sm:min-h-[42px] rounded-2xl border border-neutral-800/80 text-neutral-400 text-xs font-medium hover:text-white hover:bg-neutral-900 disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t('Groepsfoto verwijderen', 'Remove group photo')}</span>
                    </motion.button>
                  )}
                </AnimatePresence>
              </div>

              <form onSubmit={handleSaveName} className="w-full text-left">
                <label
                  htmlFor="group-name-input"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-2 px-1"
                >
                  {t('Groepsnaam', 'Group name')}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="group-name-input"
                    type="text"
                    value={draftName}
                    onChange={(e) => {
                      setDraftName(e.target.value);
                      if (error) setError(null);
                      if (savedNotice) setSavedNotice(null);
                    }}
                    maxLength={40}
                    autoComplete="off"
                    placeholder={t('Groepsnaam', 'Group name')}
                    className="flex-1 min-w-0 bg-black border border-neutral-800 focus:border-white rounded-2xl px-4 py-3 text-base text-white placeholder-neutral-600 outline-none transition-colors duration-150"
                  />
                  <button
                    type="submit"
                    disabled={!canSaveName}
                    className="shrink-0 h-[48px] px-4 rounded-2xl bg-white text-black text-sm font-semibold hover:bg-neutral-200 disabled:bg-neutral-900 disabled:text-neutral-600 transition-colors"
                  >
                    {t('Opslaan', 'Save')}
                  </button>
                </div>
              </form>

              <div className="min-h-[24px] mt-3 flex items-center justify-center">
                <AnimatePresence mode="wait">
                  {error ? (
                    <motion.p
                      key={error}
                      initial={{opacity: 0, y: -4}}
                      animate={{opacity: 1, y: 0}}
                      exit={{opacity: 0, y: -4}}
                      transition={{duration: 0.15}}
                      className="text-xs text-neutral-400"
                    >
                      {error}
                    </motion.p>
                  ) : savedNotice ? (
                    <motion.p
                      key={savedNotice}
                      initial={{opacity: 0, y: -4}}
                      animate={{opacity: 1, y: 0}}
                      exit={{opacity: 0, y: -4}}
                      transition={{duration: 0.15}}
                      className="text-xs text-neutral-300"
                    >
                      {savedNotice}
                    </motion.p>
                  ) : null}
                </AnimatePresence>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
