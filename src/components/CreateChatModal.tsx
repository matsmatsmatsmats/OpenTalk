import {Check, Plus, UserRound, X} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {type FormEvent, useEffect, useMemo, useRef, useState} from 'react';
import {useLanguage} from '../i18n/index.tsx';
import type {BadgeColor, UserSummary} from '../types.ts';
import {
  TRANSITION_BACKDROP,
  TRANSITION_MICRO_CONTROL,
  TRANSITION_MODAL_DIALOG,
} from '../utils/motionPresets.ts';
import {UserAvatar} from './UserAvatar.tsx';
import {getEffectiveBadgeColor, GuestBadge, VerifiedBadge} from './VerifiedBadge.tsx';

interface SelectedParticipant {
  name: string;
  avatarUrl?: string | null;
  isGuest?: boolean;
}

interface CreateChatModalProps {
  open: boolean;
  isAuthenticated?: boolean;
  authToken?: string | null;
  knownUsers?: UserSummary[];
  guestUsers?: Record<string, boolean>;
  currentSenderName: string;
  verifiedBadges?: Record<string, BadgeColor>;
  onClose: () => void;
  onViewProfile?: (user: {name: string; isGuest?: boolean}) => void;
  onCreateChat: (
    targetNames: string[],
    chatName?: string,
  ) => Promise<{ok: boolean; error?: string}>;
}

export function CreateChatModal({
  open,
  knownUsers = [],
  guestUsers = {},
  currentSenderName,
  verifiedBadges,
  onClose,
  onViewProfile,
  onCreateChat,
}: CreateChatModalProps) {
  const {t, locale} = useLanguage();
  const [targetName, setTargetName] = useState('');
  const [groupName, setGroupName] = useState('');
  const [selectedUsers, setSelectedUsers] = useState<SelectedParticipant[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  const isSubmittingRef = useRef(isSubmitting);
  const backdropMouseDownRef = useRef(false);
  onCloseRef.current = onClose;
  isSubmittingRef.current = isSubmitting;

  useEffect(() => {
    if (!open) {
      setTargetName('');
      setGroupName('');
      setSelectedUsers([]);
      setError(null);
      setIsSubmitting(false);
      return;
    }
    const timer = window.setTimeout(() => {
      const active = document.activeElement;
      if (!active || active === document.body || active.tagName === 'BUTTON') {
        inputRef.current?.focus();
      }
    }, 60);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmittingRef.current) {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const suggestions = useMemo(() => {
    const qLower = targetName.trim().toLowerCase();
    const selfLower = currentSenderName.trim().toLowerCase();
    return knownUsers
      .filter((u) => {
        const uLower = u.name.trim().toLowerCase();
        if (!uLower || uLower === selfLower) {
          return false;
        }
        return !qLower || uLower.includes(qLower);
      })
      .sort((a, b) => {
        if (qLower) {
          const aStarts = a.name.toLowerCase().startsWith(qLower) ? 1 : 0;
          const bStarts = b.name.toLowerCase().startsWith(qLower) ? 1 : 0;
          if (aStarts !== bStarts) {
            return bStarts - aStarts;
          }
        }
        if (a.online !== b.online) {
          return a.online ? -1 : 1;
        }
        return a.name.localeCompare(b.name, locale, {sensitivity: 'base'});
      });
  }, [currentSenderName, knownUsers, locale, targetName]);

  const effectiveTargetCount = useMemo(() => {
    const selfLower = currentSenderName.trim().toLowerCase();
    const set = new Set(selectedUsers.map((u) => u.name.toLowerCase()));
    const typedLower = targetName.replace(/\s+/g, ' ').trim().toLowerCase();
    if (typedLower && typedLower !== selfLower) {
      set.add(typedLower);
    }
    return set.size;
  }, [currentSenderName, selectedUsers, targetName]);

  const isGroupChat = effectiveTargetCount >= 2;

  const addParticipant = (rawName: string, avatarUrl?: string | null) => {
    const cleaned = rawName.replace(/\s+/g, ' ').trim().slice(0, 28);
    if (!cleaned) {
      return;
    }
    const lower = cleaned.toLowerCase();
    if (lower === currentSenderName.trim().toLowerCase()) {
      setError(t('Je kunt jezelf niet toevoegen aan een chat.', 'You cannot add yourself to a chat.'));
      return;
    }

    const matchedSuggestion = suggestions.find((s) => s.name.toLowerCase() === lower);
    const resolvedName = matchedSuggestion?.name ?? cleaned;
    const resolvedAvatar = avatarUrl ?? matchedSuggestion?.avatarUrl ?? null;
    const resolvedGuest = Boolean(matchedSuggestion?.isGuest || guestUsers[lower]);

    setSelectedUsers((prev) => {
      if (prev.some((u) => u.name.toLowerCase() === lower)) {
        return prev;
      }
      return [...prev, {name: resolvedName, avatarUrl: resolvedAvatar, isGuest: resolvedGuest}];
    });
    setTargetName('');
    setError(null);
    inputRef.current?.focus();
  };

  const toggleSuggestion = (user: UserSummary) => {
    const lower = user.name.toLowerCase();
    const exists = selectedUsers.some((u) => u.name.toLowerCase() === lower);
    if (exists) {
      setSelectedUsers((prev) => prev.filter((u) => u.name.toLowerCase() !== lower));
    } else {
      setSelectedUsers((prev) => [
        ...prev,
        {
          name: user.name,
          avatarUrl: user.avatarUrl,
          isGuest: Boolean(user.isGuest || guestUsers[lower]),
        },
      ]);
      setTargetName('');
    }
    setError(null);
    inputRef.current?.focus();
  };

  const removeParticipant = (name: string) => {
    const lower = name.toLowerCase();
    setSelectedUsers((prev) => prev.filter((u) => u.name.toLowerCase() !== lower));
    setError(null);
    inputRef.current?.focus();
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSubmitting) {
      return;
    }

    const combined: string[] = selectedUsers.map((u) => u.name);
    const typedClean = targetName.replace(/\s+/g, ' ').trim();
    if (typedClean) {
      const lower = typedClean.toLowerCase();
      if (lower === currentSenderName.trim().toLowerCase() && combined.length === 0) {
        setError(t('Je kunt geen chat met jezelf starten.', 'You cannot start a chat with yourself.'));
        inputRef.current?.focus();
        return;
      }
      if (lower !== currentSenderName.trim().toLowerCase() && !combined.some((n) => n.toLowerCase() === lower)) {
        combined.push(typedClean);
      }
    }

    if (combined.length === 0) {
      setError(t('Voeg minstens één gebruikersnaam toe om door te gaan.', 'Add at least one username to continue.'));
      inputRef.current?.focus();
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      const cleanedGroup = groupName.replace(/\s+/g, ' ').trim();
      const result = await onCreateChat(combined, cleanedGroup || undefined);
      if (result.ok) {
        onClose();
      } else {
        setError(result.error || t('Kon chat niet aanmaken.', 'Could not create chat.'));
        inputRef.current?.focus();
      }
    } catch {
      setError(t('Kon chat niet aanmaken.', 'Could not create chat.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const canAddTyped = targetName.trim().length > 0 && !isSubmitting;
  const canSubmit = (selectedUsers.length > 0 || targetName.trim().length > 0) && !isSubmitting;
  const totalSelectedCount = selectedUsers.length;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="create-chat-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-chat-title"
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
            initial={{opacity: 0, scale: 0.96, y: 12}}
            animate={{opacity: 1, scale: 1, y: 0}}
            exit={{opacity: 0, scale: 0.97, y: 8}}
            transition={TRANSITION_MODAL_DIALOG}
            className="relative w-full h-dvh sm:h-auto sm:max-w-md sm:max-h-[90vh] overflow-hidden sm:overflow-y-auto rounded-none sm:rounded-3xl border-0 sm:border border-neutral-800 bg-black sm:bg-neutral-950 p-0 sm:p-9 shadow-none sm:shadow-2xl flex flex-col items-center text-center"
          >
            <div className="flex sm:hidden w-full items-center justify-between px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 border-b border-neutral-900 shrink-0">
              <span className="text-base font-bold tracking-tight text-white">{t('Nieuwe chat', 'New chat')}</span>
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

            <div className="w-full flex-1 min-h-0 overflow-y-auto px-5 py-5 sm:p-0 sm:overflow-visible flex flex-col items-center">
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
                id="create-chat-title"
                className="text-2xl sm:text-3xl font-bold tracking-tight text-white mb-2"
              >
                {t('Met wie wil je chatten?', 'Who would you like to chat with?')}
              </h2>

              <p className="text-sm text-neutral-400 mb-5">
                {t('Voeg één of zoveel mensen toe als je wilt.', 'Add one or as many people as you want.')}
              </p>

              <div className="w-full mb-3">
                <input
                  type="text"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  maxLength={40}
                  autoComplete="off"
                  aria-label={t('Naam van de chat (optioneel)', 'Chat name (optional)')}
                  placeholder={t('Naam van de groepschat (optioneel)', 'Group chat name (optional)')}
                  className="w-full bg-black border border-neutral-800 focus:border-white rounded-2xl px-4 py-3 text-base text-white placeholder-neutral-600 text-left outline-none transition-colors duration-150"
                />
              </div>

              <AnimatePresence initial={false}>
                {totalSelectedCount > 0 && (
                  <motion.div
                    key="selected-participants-wrap"
                    initial={{opacity: 0, height: 0, marginBottom: 0}}
                    animate={{opacity: 1, height: 'auto', marginBottom: 14}}
                    exit={{opacity: 0, height: 0, marginBottom: 0}}
                    transition={TRANSITION_MICRO_CONTROL}
                    className="w-full max-h-28 overflow-y-auto flex flex-wrap items-center justify-center gap-1.5 px-1 py-0.5"
                  >
                    <AnimatePresence initial={false}>
                      {selectedUsers.map((user) => {
                        const userIsGuest = Boolean(
                          user.isGuest || guestUsers[user.name.trim().toLowerCase()],
                        );
                        return (
                          <motion.span
                            key={user.name.toLowerCase()}
                            initial={{opacity: 0, scale: 0.9}}
                            animate={{opacity: 1, scale: 1}}
                            exit={{opacity: 0, scale: 0.88}}
                            transition={TRANSITION_MICRO_CONTROL}
                            className="inline-flex items-center gap-1.5 pl-1.5 pr-2 py-1 rounded-full bg-neutral-900 border border-neutral-700 text-xs font-medium text-neutral-100"
                          >
                            <UserAvatar name={user.name} avatarUrl={user.avatarUrl} size="xs" />
                            <span className="max-w-[130px] truncate">{user.name}</span>
                            <GuestBadge isGuest={userIsGuest} />
                            {!userIsGuest && (
                              <VerifiedBadge
                                color={getEffectiveBadgeColor(user.name, verifiedBadges)}
                                size="xs"
                              />
                            )}
                            <button
                              type="button"
                              disabled={isSubmitting}
                              onClick={() => removeParticipant(user.name)}
                              aria-label={t(`${user.name} verwijderen`, `Remove ${user.name}`)}
                              className="p-1 sm:p-0.5 rounded-full text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors"
                            >
                              <X className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                            </button>
                          </motion.span>
                        );
                      })}
                    </AnimatePresence>
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="w-full flex items-center gap-2">
                <input
                  ref={inputRef}
                  type="text"
                  value={targetName}
                  onChange={(e) => {
                    setTargetName(e.target.value);
                    if (error) {
                      setError(null);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && targetName.trim() && selectedUsers.length > 0) {
                      e.preventDefault();
                      addParticipant(targetName);
                    }
                  }}
                  maxLength={28}
                  autoComplete="off"
                  aria-label={t('Gebruikersnaam', 'Username')}
                  placeholder={
                    totalSelectedCount > 0
                      ? t('Nog iemand toevoegen...', 'Add someone else...')
                      : t('Gebruikersnaam', 'Username')
                  }
                  className="flex-1 min-w-0 bg-black border border-neutral-800 focus:border-white rounded-2xl px-4 py-3.5 text-base text-white placeholder-neutral-600 text-left outline-none transition-colors duration-150"
                />
                <button
                  type="button"
                  disabled={!canAddTyped}
                  onClick={() => addParticipant(targetName)}
                  aria-label={t('Persoon toevoegen', 'Add person')}
                  title={t('Toevoegen aan lijst', 'Add to list')}
                  className="shrink-0 h-[54px] px-4 rounded-2xl border border-neutral-800 bg-black text-white hover:bg-neutral-900 hover:border-neutral-600 disabled:opacity-35 disabled:hover:bg-black disabled:hover:border-neutral-800 transition-colors flex items-center gap-1.5 text-sm font-medium"
                >
                  <Plus className="w-4 h-4" />
                  <span className="hidden sm:inline">{t('Voeg toe', 'Add')}</span>
                </button>
              </div>

              <AnimatePresence>
                {suggestions.length > 0 && (
                  <motion.div
                    key="chat-suggestions-box"
                    initial={{opacity: 0, y: 6}}
                    animate={{opacity: 1, y: 0}}
                    exit={{opacity: 0, y: 4}}
                    transition={TRANSITION_MICRO_CONTROL}
                    className="w-full mt-3 rounded-2xl border border-neutral-800/90 bg-black/80 overflow-hidden text-left"
                  >
                    <div className="px-3.5 py-2 border-b border-neutral-900 flex items-center justify-between text-[11px] font-medium text-neutral-500 uppercase tracking-wider">
                      <span>{t('Gebruikers', 'Users')}</span>
                      {totalSelectedCount > 0 && (
                        <span className="tabular-nums text-neutral-400">
                          {t(`${totalSelectedCount} geselecteerd`, `${totalSelectedCount} selected`)}
                        </span>
                      )}
                    </div>
                    <div className="sm:max-h-52 sm:overflow-y-auto divide-y divide-neutral-900/80">
                      {suggestions.map((user) => {
                        const isSelected = selectedUsers.some(
                          (u) => u.name.toLowerCase() === user.name.toLowerCase(),
                        );
                        const userIsGuest = Boolean(
                          user.isGuest || guestUsers[user.name.trim().toLowerCase()],
                        );
                        return (
                          <div
                            key={user.name.toLowerCase()}
                            className={`w-full min-h-[52px] sm:min-h-0 flex items-center gap-2 px-3.5 py-2 transition-colors ${
                              isSelected ? 'bg-neutral-900/90' : 'hover:bg-neutral-900'
                            }`}
                          >
                            {onViewProfile ? (
                              <button
                                type="button"
                                disabled={isSubmitting}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onViewProfile({name: user.name, isGuest: userIsGuest});
                                }}
                                aria-label={t(`Profiel van ${user.name} bekijken`, `View ${user.name}'s profile`)}
                                title={t('Profiel bekijken', 'View profile')}
                                className="relative shrink-0 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 transition-transform hover:scale-105 disabled:opacity-50"
                              >
                                <UserAvatar name={user.name} avatarUrl={user.avatarUrl} size="sm" />
                                {user.online && (
                                  <span
                                    title="Online"
                                    className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-orange-500 ring-2 ring-black"
                                  />
                                )}
                              </button>
                            ) : (
                              <div className="relative shrink-0">
                                <UserAvatar name={user.name} avatarUrl={user.avatarUrl} size="sm" />
                                {user.online && (
                                  <span
                                    title="Online"
                                    className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-orange-500 ring-2 ring-black"
                                  />
                                )}
                              </div>
                            )}
                            <button
                              type="button"
                              disabled={isSubmitting}
                              onClick={() => toggleSuggestion(user)}
                              className="flex-1 min-w-0 flex items-center gap-2 py-0.5 text-left disabled:opacity-50"
                            >
                              <span className="flex-1 min-w-0 flex items-center gap-1.5 text-sm font-medium text-neutral-200">
                                <span className="truncate">{user.name}</span>
                                <GuestBadge isGuest={userIsGuest} />
                                {!userIsGuest && (
                                  <VerifiedBadge
                                    color={
                                      user.verifiedColor ??
                                      getEffectiveBadgeColor(user.name, verifiedBadges)
                                    }
                                    size="xs"
                                  />
                                )}
                              </span>
                              {isSelected ? (
                                <span className="w-5 h-5 rounded-full bg-white text-black flex items-center justify-center shrink-0">
                                  <Check className="w-3 h-3 stroke-[2.5]" />
                                </span>
                              ) : (
                                <span
                                  className={`text-[11px] shrink-0 ${
                                    user.online ? 'text-neutral-400' : 'text-neutral-600'
                                  }`}
                                >
                                  {user.online ? 'Online' : 'Offline'}
                                </span>
                              )}
                            </button>
                            {onViewProfile && (
                              <button
                                type="button"
                                disabled={isSubmitting}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onViewProfile({name: user.name, isGuest: userIsGuest});
                                }}
                                aria-label={t(`Profiel van ${user.name} bekijken`, `View ${user.name}'s profile`)}
                                title={t('Profiel bekijken', 'View profile')}
                                className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-neutral-500 hover:text-white hover:bg-neutral-800 transition-colors disabled:opacity-50"
                              >
                                <UserRound className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="min-h-[24px] mt-2.5 flex items-center justify-center">
                <AnimatePresence mode="wait">
                  {error && (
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
                  )}
                </AnimatePresence>
              </div>
            </div>

            <div className="w-full px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] bg-black sm:bg-transparent border-t border-neutral-900 sm:border-t-0 sm:p-0 shrink-0">
              <button
                type="submit"
                disabled={!canSubmit}
                className="sm:mt-2 w-full min-h-[52px] rounded-2xl bg-white text-black text-base font-semibold hover:bg-neutral-200 disabled:bg-neutral-900 disabled:text-neutral-600 transition-colors duration-150"
              >
                {isSubmitting
                  ? t('Chat aanmaken...', 'Creating chat...')
                  : isGroupChat
                    ? t(`Groepschat starten (${effectiveTargetCount})`, `Start group chat (${effectiveTargetCount})`)
                    : t('Chat starten', 'Start chat')}
              </button>
            </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
