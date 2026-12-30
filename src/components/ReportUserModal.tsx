import {Flag, X} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {type FormEvent, useEffect, useRef, useState} from 'react';
import {useLanguage} from '../i18n/index.tsx';
import type {BadgeColor} from '../types.ts';
import {
  TRANSITION_BACKDROP,
  TRANSITION_MICRO_CONTROL,
} from '../utils/motionPresets.ts';
import {UserAvatar} from './UserAvatar.tsx';
import {getEffectiveBadgeColor, GuestBadge, VerifiedBadge} from './VerifiedBadge.tsx';

interface ReportUserModalProps {
  targetName: string | null;
  targetAvatarUrl?: string;
  targetIsGuest?: boolean;
  verifiedBadges?: Record<string, BadgeColor>;
  onClose: () => void;
  onSubmitReport: (targetName: string, reason: string) => Promise<{ok: boolean; error?: string}>;
}

export function ReportUserModal({
  targetName,
  targetAvatarUrl,
  targetIsGuest = false,
  verifiedBadges,
  onClose,
  onSubmitReport,
}: ReportUserModalProps) {
  const {t} = useLanguage();
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const backdropMouseDownRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const isSubmittingRef = useRef(isSubmitting);
  onCloseRef.current = onClose;
  isSubmittingRef.current = isSubmitting;

  useEffect(() => {
    if (!targetName) {
      setReason('');
      setError(null);
      setIsSubmitting(false);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmittingRef.current) {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [targetName]);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!targetName || isSubmitting) {
      return;
    }
    setError(null);
    setIsSubmitting(true);
    try {
      const res = await onSubmitReport(targetName, reason.trim());
      if (res.ok) {
        onClose();
      } else {
        setError(res.error || t('Kon gebruiker niet melden.', 'Could not report user.'));
      }
    } catch {
      setError(t('Verbindingsfout bij het verzenden van de melding.', 'Connection error while submitting the report.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const badgeColor = getEffectiveBadgeColor(targetName, verifiedBadges);

  return (
    <AnimatePresence>
      {targetName && (
        <motion.div
          key="report-user-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="report-user-title"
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
            if (startedOnBackdrop && e.target === e.currentTarget && !isSubmitting) {
              onClose();
            }
          }}
          className="fixed inset-0 z-50 bg-black sm:bg-black/80 sm:backdrop-blur-md flex items-center justify-center p-0 sm:p-6"
        >
          <motion.form
            onSubmit={handleSubmit}
            onClick={(e) => e.stopPropagation()}
            initial={{opacity: 0, y: 10}}
            animate={{opacity: 1, y: 0}}
            exit={{opacity: 0, y: -6}}
            transition={{duration: 0.2, ease: [0.16, 1, 0.3, 1]}}
            className="relative w-full h-dvh sm:h-auto sm:max-w-md rounded-none sm:rounded-3xl border-0 sm:border border-neutral-800 bg-black sm:bg-neutral-950 p-0 sm:p-8 shadow-none sm:shadow-2xl flex flex-col items-center text-center overflow-hidden"
          >
            <div className="flex sm:hidden w-full items-center justify-between px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 border-b border-neutral-900 shrink-0">
              <span className="text-base font-bold tracking-tight text-white">{t('Gebruiker melden', 'Report user')}</span>
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                aria-label={t('Sluiten', 'Close')}
                className="w-11 h-11 rounded-full bg-neutral-900 text-neutral-300 hover:text-white hover:bg-neutral-800 flex items-center justify-center transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              aria-label={t('Sluiten', 'Close')}
              className="hidden sm:flex absolute top-5 right-5 p-2 rounded-xl text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="w-full flex-1 min-h-0 overflow-y-auto px-5 py-6 sm:p-0 sm:overflow-visible flex flex-col items-center justify-center sm:justify-start">
              <div className="w-11 h-11 rounded-2xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-white mb-4">
                <Flag className="w-5 h-5" />
              </div>

              <h2 id="report-user-title" className="text-xl sm:text-2xl font-bold text-white mb-2">
                {t('Gebruiker melden', 'Report user')}
              </h2>

              <div className="flex items-center gap-2 mb-3">
                <UserAvatar name={targetName} avatarUrl={targetAvatarUrl} size="sm" />
                <span className="text-sm font-semibold text-white">{targetName}</span>
                <GuestBadge isGuest={targetIsGuest} />
                {!targetIsGuest && <VerifiedBadge color={badgeColor} size="sm" />}
              </div>

              <p className="text-xs sm:text-sm text-neutral-400 mb-5 leading-relaxed">
                {t(
                  `Als je ${targetName} meldt, wordt deze gebruiker direct voor jou geblokkeerd en komt de melding bij de eigenaar terecht.`,
                  `Reporting ${targetName} immediately blocks them for you and sends the report to the owner.`,
                )}
              </p>

              <div className="w-full text-left mb-4">
                <label
                  htmlFor="report-reason-input"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-2 px-1"
                >
                  {t('Reden (verplicht)', 'Reason (required)')}
                </label>
                <textarea
                  id="report-reason-input"
                  rows={3}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={t('Waarom meld je deze gebruiker?', 'Why are you reporting this user?')}
                  className="w-full resize-none bg-black border border-neutral-800 focus:border-white rounded-2xl px-4 py-3 text-base sm:text-sm text-white placeholder-neutral-600 outline-none transition-colors duration-150"
                />
              </div>

              <AnimatePresence>
                {error && (
                  <motion.p
                    key="report-error"
                    initial={{opacity: 0, y: -4}}
                    animate={{opacity: 1, y: 0}}
                    exit={{opacity: 0, y: -4}}
                    transition={TRANSITION_MICRO_CONTROL}
                    className="text-xs text-red-400 mb-3"
                  >
                    {error}
                  </motion.p>
                )}
              </AnimatePresence>
            </div>

            <div className="w-full flex items-center gap-2.5 px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] bg-black sm:bg-transparent border-t border-neutral-900 sm:border-t-0 sm:p-0 shrink-0">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="flex-1 min-h-[48px] sm:min-h-[46px] rounded-2xl border border-neutral-800 bg-black text-neutral-300 hover:text-white hover:bg-neutral-900 text-sm font-medium transition-colors"
              >
                {t('Annuleren', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={isSubmitting || !reason.trim()}
                className="flex-1 min-h-[48px] sm:min-h-[46px] rounded-2xl bg-white text-black hover:bg-neutral-200 disabled:opacity-50 text-sm font-semibold transition-colors"
              >
                {isSubmitting ? t('Verzenden...', 'Sending...') : t('Melden & Blokkeren', 'Report & Block')}
              </button>
            </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
