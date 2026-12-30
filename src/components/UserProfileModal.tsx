import {Flag, Lock, MessageCircle, ShieldCheck, X} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {useEffect, useRef, useState} from 'react';
import {useLanguage} from '../i18n/index.tsx';
import type {BadgeColor} from '../types.ts';
import {
  TRANSITION_BACKDROP,
  TRANSITION_MICRO_CONTROL,
  TRANSITION_MODAL_DIALOG,
} from '../utils/motionPresets.ts';
import {UserAvatar} from './UserAvatar.tsx';
import {getEffectiveBadgeColor, GuestBadge, VerifiedBadge} from './VerifiedBadge.tsx';

interface UserProfileModalProps {
  targetName: string | null;
  targetAvatarUrl?: string;
  targetBio?: string;
  targetIsGuest?: boolean;
  verifiedBadges?: Record<string, BadgeColor>;
  isBlockedByMe?: boolean;
  hasBlockedMe?: boolean;
  hasExistingDm?: boolean;
  onClose: () => void;
  onStartChat: (targetName: string) => Promise<{ok: boolean; error?: string}>;
  onBlockUser?: (targetName: string) => Promise<{ok: boolean; error?: string}>;
  onUnblockUser?: (targetName: string) => Promise<{ok: boolean; error?: string}>;
  onReportAndBlock: (targetName: string) => void;
}

export function UserProfileModal({
  targetName,
  targetAvatarUrl,
  targetBio,
  targetIsGuest = false,
  verifiedBadges,
  isBlockedByMe = false,
  hasBlockedMe = false,
  hasExistingDm = false,
  onClose,
  onStartChat,
  onBlockUser,
  onUnblockUser,
  onReportAndBlock,
}: UserProfileModalProps) {
  const {t} = useLanguage();
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isAvatarZoomed, setIsAvatarZoomed] = useState(false);
  const backdropMouseDownRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const isBusyRef = useRef(isBusy);
  const isAvatarZoomedRef = useRef(isAvatarZoomed);
  onCloseRef.current = onClose;
  isBusyRef.current = isBusy;
  isAvatarZoomedRef.current = isAvatarZoomed;

  useEffect(() => {
    if (!targetName) {
      setIsBusy(false);
      setError(null);
      setIsAvatarZoomed(false);
      return;
    }
    setIsAvatarZoomed(false);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isAvatarZoomedRef.current) {
          e.stopPropagation();
          setIsAvatarZoomed(false);
          return;
        }
        if (!isBusyRef.current) {
          e.stopPropagation();
          onCloseRef.current();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [targetName]);

  const badgeColor = targetName ? getEffectiveBadgeColor(targetName, verifiedBadges) : null;
  const isBlockedEitherWay = isBlockedByMe || hasBlockedMe;
  const canOpenChat = !isBlockedEitherWay || hasExistingDm;

  const handleStartChat = async () => {
    if (!targetName || isBusy || !canOpenChat) {
      return;
    }
    setError(null);
    setIsBusy(true);
    try {
      const res = await onStartChat(targetName);
      if (res.ok) {
        onClose();
      } else {
        setError(res.error || t('Kon chat niet starten.', 'Could not start chat.'));
      }
    } catch {
      setError(t('Verbindingsfout bij het starten van de chat.', 'Connection error while starting the chat.'));
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleBlock = async () => {
    if (!targetName || isBusy) {
      return;
    }
    setError(null);
    setIsBusy(true);
    try {
      const res = isBlockedByMe
        ? await onUnblockUser?.(targetName)
        : await onBlockUser?.(targetName);
      if (res && !res.ok) {
        setError(res.error || t('Actie mislukt.', 'Action failed.'));
      }
    } catch {
      setError(t('Verbindingsfout bij blokkeren.', 'Connection error while blocking.'));
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <AnimatePresence>
      {targetName && (
        <motion.div
          key="user-profile-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="user-profile-title"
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
          className="fixed inset-0 z-[60] bg-black sm:bg-black/80 sm:backdrop-blur-md flex items-center justify-center p-0 sm:p-6"
        >
          <motion.div
            onClick={(e) => e.stopPropagation()}
            initial={{opacity: 0, scale: 0.96, y: 12}}
            animate={{opacity: 1, scale: 1, y: 0}}
            exit={{opacity: 0, scale: 0.97, y: 8}}
            transition={TRANSITION_MODAL_DIALOG}
            className="relative w-full h-dvh sm:h-auto sm:max-w-sm rounded-none sm:rounded-3xl border-0 sm:border sm:border-neutral-800 bg-black sm:bg-neutral-950 p-0 sm:p-7 shadow-none sm:shadow-2xl flex flex-col items-center text-center overflow-hidden"
          >
            <div className="flex sm:hidden w-full items-center justify-between px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 border-b border-neutral-900 shrink-0">
              <span className="text-base font-bold tracking-tight text-white">{t('Profiel', 'Profile')}</span>
              <button
                type="button"
                onClick={onClose}
                disabled={isBusy}
                aria-label={t('Sluiten', 'Close')}
                className="w-11 h-11 rounded-full bg-neutral-900 text-neutral-300 hover:text-white hover:bg-neutral-800 flex items-center justify-center transition-colors disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              disabled={isBusy}
              aria-label={t('Sluiten', 'Close')}
              className="hidden sm:flex absolute top-4 right-4 p-2 rounded-xl text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors disabled:opacity-50"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="w-full flex-1 flex flex-col items-center justify-center sm:justify-start px-6 py-8 sm:p-0 sm:pt-3">
              {targetAvatarUrl ? (
                <button
                  type="button"
                  onClick={() => setIsAvatarZoomed(true)}
                  aria-label={t(`Profielfoto van ${targetName} in volledig beeld bekijken`, `View ${targetName}'s profile photo fullscreen`)}
                  title={t('Klik om te vergroten', 'Click to zoom')}
                  className="rounded-full cursor-zoom-in transition-transform duration-150 hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                >
                  <UserAvatar name={targetName} avatarUrl={targetAvatarUrl} size="xl" />
                </button>
              ) : (
                <UserAvatar name={targetName} avatarUrl={targetAvatarUrl} size="xl" />
              )}

              <div className="mt-4 flex items-center justify-center gap-1.5 max-w-full">
                <h2
                  id="user-profile-title"
                  className="text-xl font-bold tracking-tight text-white truncate"
                >
                  {targetName}
                </h2>
                <GuestBadge isGuest={targetIsGuest} />
                {!targetIsGuest && <VerifiedBadge color={badgeColor} size="md" />}
              </div>

              {targetBio?.trim() && (
                <p className="mt-2.5 max-w-full text-sm text-neutral-300 leading-relaxed whitespace-pre-wrap break-words">
                  {targetBio.trim()}
                </p>
              )}

              {isBlockedEitherWay && (
                <div className="mt-3 w-full rounded-2xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 flex items-center gap-2 text-left text-xs text-amber-300">
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>
                    {isBlockedByMe
                      ? t('Je hebt deze gebruiker geblokkeerd. Jullie chat is bevroren tot je deblokkeert.', 'You blocked this user. Your chat is frozen until you unblock them.')
                      : t('Deze gebruiker heeft je geblokkeerd. Jullie chat is bevroren.', 'This user has blocked you. Your chat is frozen.')}
                  </span>
                </div>
              )}

              <AnimatePresence>
                {error && (
                  <motion.p
                    key="profile-error"
                    initial={{opacity: 0, y: -4}}
                    animate={{opacity: 1, y: 0}}
                    exit={{opacity: 0, y: -4}}
                    transition={TRANSITION_MICRO_CONTROL}
                    className="mt-3 text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2 w-full"
                  >
                    {error}
                  </motion.p>
                )}
              </AnimatePresence>

              <div className="w-full mt-7 flex flex-col gap-2.5">
                {canOpenChat && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleStartChat()}
                    className="w-full min-h-[48px] sm:min-h-[46px] rounded-full bg-white text-black hover:bg-neutral-200 disabled:opacity-50 text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                  >
                    <MessageCircle className="w-4 h-4 shrink-0" />
                    <span>
                      {isBusy
                        ? t('Chat openen...', 'Opening chat...')
                        : hasExistingDm && isBlockedEitherWay
                          ? t('Bevroren chat openen', 'Open frozen chat')
                          : t('Chat starten', 'Start chat')}
                    </span>
                  </button>
                )}

                {isBlockedByMe && onUnblockUser && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleToggleBlock()}
                    className="w-full min-h-[48px] sm:min-h-[46px] rounded-full bg-neutral-900 border border-neutral-800 text-white hover:bg-neutral-800 disabled:opacity-50 text-sm font-medium flex items-center justify-center gap-2 transition-colors"
                  >
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>{t('Deblokkeren', 'Unblock')}</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    const target = targetName;
                    onClose();
                    onReportAndBlock(target);
                  }}
                  className="self-center mt-1 px-3 py-1.5 rounded-full text-neutral-500 hover:text-neutral-300 hover:bg-neutral-900/70 disabled:opacity-50 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Flag className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('Melden & blokkeren', 'Report & block')}</span>
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}

      {targetName && targetAvatarUrl && isAvatarZoomed && (
        <motion.div
          key="user-avatar-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={t(`Profielfoto van ${targetName}`, `${targetName}'s profile photo`)}
          initial={{opacity: 0}}
          animate={{opacity: 1}}
          exit={{opacity: 0}}
          transition={TRANSITION_BACKDROP}
          onClick={() => setIsAvatarZoomed(false)}
          className="fixed inset-0 z-[70] bg-black/95 backdrop-blur-md flex items-center justify-center p-4 sm:p-8 cursor-zoom-out"
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIsAvatarZoomed(false);
            }}
            aria-label={t('Sluiten', 'Close')}
            className="absolute top-[max(1rem,env(safe-area-inset-top))] right-4 sm:top-6 sm:right-6 w-11 h-11 rounded-full bg-neutral-900/90 border border-neutral-800 text-neutral-200 hover:text-white hover:bg-neutral-800 flex items-center justify-center transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
          <motion.img
            src={targetAvatarUrl}
            alt={t(`Profielfoto van ${targetName}`, `${targetName}'s profile photo`)}
            initial={{opacity: 0, scale: 0.92}}
            animate={{opacity: 1, scale: 1}}
            exit={{opacity: 0, scale: 0.94}}
            transition={TRANSITION_MODAL_DIALOG}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-full w-auto h-auto object-contain rounded-2xl shadow-2xl cursor-default select-none"
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
