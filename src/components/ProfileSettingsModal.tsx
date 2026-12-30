import {
  BadgeCheck,
  Bell,
  BellOff,
  Camera,
  Check,
  Eye,
  EyeOff,
  Flag,
  Gauge,
  Globe,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  ShieldBan,
  ShieldCheck,
  Trash2,
  UserX,
  X,
} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {type ChangeEvent, type FormEvent, useEffect, useMemo, useRef, useState} from 'react';
import {useLanguage} from '../i18n/index.tsx';
import type {AdminUserRecord, BadgeColor, StoredReport, UnblockRequest} from '../types.ts';
import {useDataSaver} from '../utils/dataSaver.ts';
import {usePublicChatNotifications} from '../utils/notifications.ts';
import {
  TRANSITION_BACKDROP,
  TRANSITION_MICRO_CONTROL,
  TRANSITION_MODAL_DIALOG,
  TRANSITION_STEP_SWITCH,
  TRANSITION_VIEW_CROSSFADE,
} from '../utils/motionPresets.ts';
import {UserAvatar} from './UserAvatar.tsx';
import {BADGE_COLOR_OPTIONS, getEffectiveBadgeColor, GuestBadge, VerifiedBadge} from './VerifiedBadge.tsx';

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/png',
  'image/x-png',
  'image/gif',
  'image/webp',
]);
const ALLOWED_IMAGE_EXT_RE = /\.(jpe?g|png|gif|webp)$/i;

function isAllowedAvatarFile(file: File): boolean {
  const normalizedMime = file.type.split(';')[0].trim().toLowerCase();
  if (ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
    return true;
  }
  return (
    (!normalizedMime || normalizedMime === 'application/octet-stream') &&
    ALLOWED_IMAGE_EXT_RE.test(file.name)
  );
}

type SettingsTab = 'profile' | 'reports' | 'users';
const SETTINGS_TAB_ORDER: Record<SettingsTab, number> = {
  profile: 0,
  reports: 1,
  users: 2,
};

interface ProfileSettingsModalProps {
  open: boolean;
  senderName: string;
  isGuest?: boolean;
  avatarUrl?: string;
  bio?: string;
  nameError: string | null;
  isMats?: boolean;
  isModerator?: boolean;
  canVerifyUsers?: boolean;
  profiles?: Record<string, string>;
  verifiedBadges?: Record<string, BadgeColor>;
  blockedUsers?: string[];
  reports?: StoredReport[];
  adminUsers?: AdminUserRecord[];
  unblockRequests?: UnblockRequest[];
  onClearNameError: () => void;
  onChangeName: (name: string) => Promise<{ok: boolean; error?: string}>;
  onUpdateBio?: (bio: string) => Promise<{ok: boolean; error?: string}>;
  onChangePassword?: (newPassword: string) => Promise<{ok: boolean; error?: string}>;
  hasPassword?: boolean;
  userEmail?: string | null;
  googleEmail?: string | null;
  onLinkGoogle?: () => Promise<{ok: boolean; error?: string}>;
  onUnlinkGoogle?: () => Promise<{ok: boolean; error?: string}>;
  onLogout: () => Promise<void> | void;
  onClose: () => void;
  onUploadAvatar: (file: File) => Promise<{ok: boolean; error?: string}>;
  onRemoveAvatar: () => Promise<{ok: boolean; error?: string}>;
  onFetchReports?: () => Promise<void>;
  onDeleteReport?: (reportId: string) => Promise<boolean>;
  onFetchAdminUsers?: () => Promise<void>;
  onVerifyUser?: (
    username: string,
    verified: boolean,
    badgeColor?: BadgeColor,
  ) => Promise<{ok: boolean; error?: string}>;
  onBlockUser?: (username: string, blocked: boolean) => Promise<{ok: boolean; error?: string}>;
  onDeleteUser?: (username: string) => Promise<{ok: boolean; error?: string}>;
  onUnblockPersonalUser?: (username: string) => Promise<{ok: boolean; error?: string}>;
  onFetchUnblockRequests?: () => Promise<void>;
  onAdminUnblockUser?: (username: string) => Promise<{ok: boolean; error?: string}>;
  onRejectUnblockRequest?: (requestId: string) => Promise<{ok: boolean; error?: string}>;
  onDeleteUnblockRequest?: (requestId: string) => Promise<boolean>;
  onOpenLegal?: (type: 'privacy' | 'terms') => void;
}

function formatReportDate(timestamp: number, locale: string): string {
  return new Date(timestamp).toLocaleString(locale, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ProfileSettingsModal({
  open,
  senderName,
  isGuest = false,
  avatarUrl,
  bio = '',
  nameError,
  isMats = false,
  isModerator = false,
  canVerifyUsers = false,
  profiles = {},
  verifiedBadges,
  blockedUsers = [],
  reports = [],
  adminUsers = [],
  unblockRequests = [],
  onClearNameError,
  onChangeName,
  onUpdateBio,
  onChangePassword,
  hasPassword = true,
  userEmail = null,
  googleEmail = null,
  onLinkGoogle,
  onUnlinkGoogle,
  onLogout,
  onClose,
  onUploadAvatar,
  onRemoveAvatar,
  onFetchReports,
  onDeleteReport,
  onFetchAdminUsers,
  onVerifyUser,
  onBlockUser,
  onDeleteUser,
  onUnblockPersonalUser,
  onFetchUnblockRequests,
  onAdminUnblockUser,
  onRejectUnblockRequest,
  onDeleteUnblockRequest,
  onOpenLegal,
}: ProfileSettingsModalProps) {
  const {t, lang, setLanguage, locale} = useLanguage();
  const [dataSaverEnabled, setDataSaverEnabled] = useDataSaver();
  const [publicChatNotifsEnabled, setPublicChatNotifsEnabled] = usePublicChatNotifications();
  const [activeTab, setActiveTab] = useState<SettingsTab>('profile');
  const [tabDirection, setTabDirection] = useState<-1 | 1>(1);
  const [draftName, setDraftName] = useState(senderName);
  const [draftBio, setDraftBio] = useState(bio);
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [nameFeedback, setNameFeedback] = useState<{type: 'error' | 'success'; text: string} | null>(
    null,
  );
  const [userSearch, setUserSearch] = useState('');
  const [selectedColorsByUser, setSelectedColorsByUser] = useState<Record<string, BadgeColor>>({});
  const [confirmDeleteUserKey, setConfirmDeleteUserKey] = useState<string | null>(null);
  const [confirmDeleteReportTarget, setConfirmDeleteReportTarget] = useState<string | null>(null);
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null);
  const [moderationMessage, setModerationMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  const isBusyRef = useRef(isBusy);
  const prevSenderNameRef = useRef(senderName);
  const backdropMouseDownRef = useRef(false);
  onCloseRef.current = onClose;
  isBusyRef.current = isBusy;

  useEffect(() => {
    if (!open) {
      setError(null);
      setSavedNotice(null);
      setNameFeedback(null);
      setModerationMessage(null);
      setIsBusy(false);
      setNewPassword('');
      setShowPassword(false);
      setActiveTab('profile');
      setUserSearch('');
      setConfirmDeleteUserKey(null);
      setConfirmDeleteReportTarget(null);
      setBusyActionKey(null);
      onClearNameError();
      return;
    }
    setDraftName(senderName);
    setDraftBio(bio);
    setNameFeedback(null);
    prevSenderNameRef.current = senderName;

    const canModOnOpen =
      !isGuest && (isModerator || isMats || senderName.trim().toLowerCase() === 'admin');
    if (canModOnOpen && onFetchReports) {
      void onFetchReports();
    }
    if (canModOnOpen && onFetchUnblockRequests) {
      void onFetchUnblockRequests();
    }
    if (!isGuest && (canVerifyUsers || canModOnOpen) && onFetchAdminUsers) {
      void onFetchAdminUsers();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusyRef.current) {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
    // Only run open/close initialization when modal visibility toggles
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (open && senderName !== prevSenderNameRef.current) {
      prevSenderNameRef.current = senderName;
      setDraftName(senderName);
      setNameFeedback({type: 'success', text: t('Naam opgeslagen.', 'Name saved.')});
      setSavedNotice(t('Naam opgeslagen.', 'Name saved.'));
    }
  }, [open, senderName, t]);

  useEffect(() => {
    if (!confirmDeleteUserKey && !confirmDeleteReportTarget) {
      return;
    }
    const timer = window.setTimeout(() => {
      setConfirmDeleteUserKey(null);
      setConfirmDeleteReportTarget(null);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteUserKey, confirmDeleteReportTarget]);

  const filteredAdminUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) {
      return adminUsers;
    }
    return adminUsers.filter((u) => u.name.toLowerCase().includes(q));
  }, [adminUsers, userSearch]);

  const adminUsersMap = useMemo(() => {
    const map = new Map<string, AdminUserRecord>();
    for (const u of adminUsers) {
      map.set(u.name.trim().toLowerCase(), u);
    }
    return map;
  }, [adminUsers]);

  const handleSaveName = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isBusy) {
      return;
    }
    const cleaned = draftName.replace(/\s+/g, ' ').trim();
    if (!cleaned) {
      const msg = t('Vul een geldige naam in.', 'Please enter a valid name.');
      setNameFeedback({type: 'error', text: msg});
      setError(msg);
      return;
    }
    setError(null);
    setSavedNotice(null);
    setNameFeedback(null);
    onClearNameError();
    setIsBusy(true);
    try {
      const result = await onChangeName(cleaned);
      if (result.ok) {
        const msg = t('Naam opgeslagen.', 'Name saved.');
        setNameFeedback({type: 'success', text: msg});
        setSavedNotice(msg);
      } else {
        const msg = result.error || t('Naam wijzigen mislukt.', 'Could not change name.');
        setNameFeedback({type: 'error', text: msg});
        setError(msg);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveBio = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isBusy || !onUpdateBio) {
      return;
    }
    const cleanedBio = draftBio.replace(/\r\n/g, '\n').trim().slice(0, 160);
    setError(null);
    setSavedNotice(null);
    onClearNameError();
    setIsBusy(true);
    try {
      const result = await onUpdateBio(cleanedBio);
      if (result.ok) {
        setDraftBio(cleanedBio);
        setSavedNotice(t('Bio opgeslagen.', 'Bio saved.'));
      } else {
        setError(result.error || t('Bio opslaan mislukt.', 'Failed to save bio.'));
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleSavePassword = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isBusy || !onChangePassword) {
      return;
    }
    if (newPassword.length < 8) {
      setError(
        t(
          'Nieuw wachtwoord moet minimaal 8 tekens bevatten.',
          'New password must be at least 8 characters long.',
        ),
      );
      setSavedNotice(null);
      return;
    }

    setError(null);
    setSavedNotice(null);
    onClearNameError();
    setIsBusy(true);
    try {
      const result = await onChangePassword(newPassword);
      if (result.ok) {
        setNewPassword('');
        setSavedNotice(t('Wachtwoord aangepast.', 'Password updated.'));
      } else {
        setError(result.error || t('Wachtwoord wijzigen mislukt.', 'Failed to update password.'));
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isBusy) {
      return;
    }

    if (!isAllowedAvatarFile(file)) {
      setError(
        t(
          'Alleen afbeeldingen (JPG, PNG, GIF, WEBP) zijn toegestaan.',
          'Only images (JPG, PNG, GIF, WEBP) are allowed.',
        ),
      );
      return;
    }

    setError(null);
    setSavedNotice(null);
    setIsBusy(true);
    try {
      const result = await onUploadAvatar(file);
      if (result.ok) {
        setSavedNotice(t('Profielfoto aangepast.', 'Profile picture updated.'));
      } else {
        setError(
          result.error || t('Uploaden van profielfoto mislukt.', 'Failed to upload profile picture.'),
        );
      }
    } catch {
      setError(t('Uploaden van profielfoto mislukt.', 'Failed to upload profile picture.'));
    } finally {
      setIsBusy(false);
    }
  };

  const handleRemove = async () => {
    if (isBusy || !avatarUrl) {
      return;
    }
    setError(null);
    setSavedNotice(null);
    setIsBusy(true);
    try {
      const result = await onRemoveAvatar();
      if (result.ok) {
        setSavedNotice(t('Profielfoto verwijderd.', 'Profile picture removed.'));
      } else {
        setError(
          result.error || t('Kon profielfoto niet verwijderen.', 'Could not remove profile picture.'),
        );
      }
    } catch {
      setError(t('Kon profielfoto niet verwijderen.', 'Could not remove profile picture.'));
    } finally {
      setIsBusy(false);
    }
  };

  const handleVerifyAction = async (
    user: AdminUserRecord,
    verified: boolean,
    color: BadgeColor,
  ) => {
    if (!onVerifyUser || busyActionKey) {
      return;
    }
    const key = `verify-${user.name.toLowerCase()}`;
    setBusyActionKey(key);
    setModerationMessage(null);
    try {
      const res = await onVerifyUser(user.name, verified, color);
      if (!res.ok) {
        setModerationMessage(res.error || t('Verifiëren mislukt.', 'Verification failed.'));
      }
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleBlockAction = async (targetName: string, shouldBlock: boolean) => {
    if (!onBlockUser || busyActionKey) {
      return;
    }
    const key = `block-${targetName.toLowerCase()}`;
    setBusyActionKey(key);
    setModerationMessage(null);
    try {
      const res = await onBlockUser(targetName, shouldBlock);
      if (res.ok) {
        setModerationMessage(
          shouldBlock
            ? t(`${targetName} is geblokkeerd.`, `${targetName} has been blocked.`)
            : t(`${targetName} is gedeblokkeerd.`, `${targetName} has been unblocked.`),
        );
      } else {
        setModerationMessage(res.error || t('Actie mislukt.', 'Action failed.'));
      }
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleDeleteUserAction = async (targetName: string) => {
    if (!onDeleteUser || busyActionKey) {
      return;
    }
    const key = `delete-${targetName.toLowerCase()}`;
    setBusyActionKey(key);
    setModerationMessage(null);
    try {
      const res = await onDeleteUser(targetName);
      if (res.ok) {
        setConfirmDeleteUserKey(null);
        setConfirmDeleteReportTarget(null);
        setModerationMessage(
          t(`${targetName} is definitief verwijderd.`, `${targetName} has been permanently deleted.`),
        );
      } else {
        setModerationMessage(res.error || t('Verwijderen mislukt.', 'Deletion failed.'));
      }
    } finally {
      setBusyActionKey(null);
    }
  };

  const switchTab = (nextTab: SettingsTab) => {
    if (nextTab === activeTab) {
      return;
    }
    setTabDirection(SETTINGS_TAB_ORDER[nextTab] >= SETTINGS_TAB_ORDER[activeTab] ? 1 : -1);
    setActiveTab(nextTab);
    setModerationMessage(null);
  };

  const cleanedDraft = draftName.replace(/\s+/g, ' ').trim();
  const canSaveName = Boolean(cleanedDraft) && cleanedDraft !== senderName.trim() && !isBusy;
  const canSaveBio =
    !isGuest &&
    Boolean(onUpdateBio) &&
    draftBio.replace(/\r\n/g, '\n').trim() !== bio.replace(/\r\n/g, '\n').trim() &&
    !isBusy;
  const canSavePassword = newPassword.length >= 4 && !isBusy;
  const activeError = error || nameError;
  const myBadgeColor = isGuest ? null : getEffectiveBadgeColor(senderName, verifiedBadges);
  const canModerate =
    !isGuest && Boolean(isModerator || isMats || senderName.trim().toLowerCase() === 'admin');
  const hasTabs = !isGuest && (canModerate || canVerifyUsers);
  const modalWidthClass = activeTab === 'profile' ? 'max-w-md' : 'max-w-xl';
  const pendingUnblockCount = unblockRequests.filter((r) => r.status === 'pending').length;
  const totalModerationAttention = reports.length + pendingUnblockCount;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="profile-settings-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="profile-settings-title"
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
          className="fixed inset-0 z-50 bg-black sm:bg-black/80 sm:backdrop-blur-md flex items-stretch sm:items-center justify-center p-0 sm:p-6"
        >
          <motion.div
            onClick={(e) => e.stopPropagation()}
            initial={{opacity: 0, scale: 0.96, y: 12}}
            animate={{opacity: 1, scale: 1, y: 0}}
            exit={{opacity: 0, scale: 0.97, y: 8}}
            transition={TRANSITION_MODAL_DIALOG}
            className={`relative w-full h-dvh sm:h-auto ${modalWidthClass} sm:max-h-[90vh] overflow-hidden sm:overflow-y-auto rounded-none sm:rounded-3xl border-0 sm:border border-neutral-800 bg-black sm:bg-neutral-950 p-0 sm:p-8 shadow-none sm:shadow-2xl flex flex-col items-center text-center transition-[max-width] duration-200`}
          >
            <div className="flex sm:hidden items-center justify-between w-full shrink-0 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 border-b border-neutral-900 bg-black">
              <h2 className="text-lg font-bold tracking-tight text-white">
                {activeTab === 'profile'
                  ? t('Profiel', 'Profile')
                  : activeTab === 'reports'
                    ? t('Meldingen', 'Reports')
                    : canModerate
                      ? t('Gebruikersbeheer', 'User management')
                      : t('Verificatie', 'Verification')}
              </h2>
              <button
                type="button"
                onClick={onClose}
                disabled={isBusy}
                aria-label={t('Sluiten', 'Close')}
                className="w-11 h-11 -mr-2 rounded-xl flex items-center justify-center text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors"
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

            <div className="hidden sm:flex w-[132px] h-[38px] overflow-hidden mb-2 items-center justify-center select-none pointer-events-none shrink-0">
              <img
                src="/assets/aistudio/logo-optimized.jpg"
                alt="Opentalk"
                draggable={false}
                loading="eager"
                decoding="sync"
                className="w-full h-full object-contain object-center contrast-110 mix-blend-screen select-none"
              />
            </div>

            <AnimatePresence mode="wait" initial={false}>
              <motion.h2
                key={`desktop-title-${activeTab}`}
                id="profile-settings-title"
                initial={{opacity: 0, y: 3}}
                animate={{opacity: 1, y: 0}}
                exit={{opacity: 0, y: -3}}
                transition={TRANSITION_VIEW_CROSSFADE}
                className="hidden sm:block text-2xl sm:text-3xl font-bold tracking-tight text-white mb-5"
              >
                {activeTab === 'profile'
                  ? t('Profiel', 'Profile')
                  : activeTab === 'reports'
                    ? t('Meldingen', 'Reports')
                    : canModerate
                      ? t('Gebruikersbeheer', 'User management')
                      : t('Verificatie', 'Verification')}
              </motion.h2>
            </AnimatePresence>

            <div className="w-full flex-1 min-h-0 overflow-y-auto px-5 pt-5 pb-[max(2rem,env(safe-area-inset-bottom))] sm:p-0 sm:overflow-visible flex flex-col items-center">

            {hasTabs && (
              <div className="w-full flex items-center gap-1 p-1 rounded-2xl bg-neutral-950 sm:bg-black border border-neutral-800/90 mb-6 shrink-0">
                <button
                  type="button"
                  onClick={() => switchTab('profile')}
                  className={`relative flex-1 py-2.5 sm:py-2 px-3 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                    activeTab === 'profile' ? 'text-black' : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  {activeTab === 'profile' && (
                    <motion.span
                      layoutId="settings-tab-pill"
                      transition={TRANSITION_MICRO_CONTROL}
                      className="absolute inset-0 rounded-xl bg-white"
                    />
                  )}
                  <span className="relative z-10">{t('Profiel', 'Profile')}</span>
                </button>
                {canModerate && (
                  <button
                    type="button"
                    onClick={() => {
                      switchTab('reports');
                      if (onFetchReports) void onFetchReports();
                      if (onFetchUnblockRequests) void onFetchUnblockRequests();
                      if (onFetchAdminUsers) void onFetchAdminUsers();
                    }}
                    className={`relative flex-1 py-2.5 sm:py-2 px-3 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                      activeTab === 'reports' ? 'text-black' : 'text-neutral-400 hover:text-white'
                    }`}
                  >
                    {activeTab === 'reports' && (
                      <motion.span
                        layoutId="settings-tab-pill"
                        transition={TRANSITION_MICRO_CONTROL}
                        className="absolute inset-0 rounded-xl bg-white"
                      />
                    )}
                    <span className="relative z-10">
                      {t('Meldingen', 'Reports')}
                      {totalModerationAttention > 0 ? ` (${totalModerationAttention})` : ''}
                    </span>
                  </button>
                )}
                {(canVerifyUsers || canModerate) && (
                  <button
                    type="button"
                    onClick={() => {
                      switchTab('users');
                      if (onFetchAdminUsers) void onFetchAdminUsers();
                    }}
                    className={`relative flex-1 py-2.5 sm:py-2 px-3 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                      activeTab === 'users' ? 'text-black' : 'text-neutral-400 hover:text-white'
                    }`}
                  >
                    {activeTab === 'users' && (
                      <motion.span
                        layoutId="settings-tab-pill"
                        transition={TRANSITION_MICRO_CONTROL}
                        className="absolute inset-0 rounded-xl bg-white"
                      />
                    )}
                    <span className="relative z-10">
                      {canModerate ? t('Gebruikers', 'Users') : t('Verificatie', 'Verification')}
                    </span>
                  </button>
                )}
              </div>
            )}

            <AnimatePresence mode="wait" initial={false} custom={tabDirection}>
            {activeTab === 'profile' && (
              <motion.div
                key="tab-profile"
                custom={tabDirection}
                initial={{opacity: 0, x: tabDirection * 14}}
                animate={{opacity: 1, x: 0}}
                exit={{opacity: 0, x: tabDirection * -14}}
                transition={TRANSITION_STEP_SWITCH}
                className="w-full flex flex-col items-center"
              >
                <div className="relative mb-3">
                  <UserAvatar name={senderName || '?'} avatarUrl={avatarUrl} size="xl" />
                </div>

                {senderName && (
                  <div className="mb-5 flex flex-col items-center gap-1">
                    <div className="flex items-center justify-center gap-1.5">
                      <span className="text-base font-semibold text-white">{senderName}</span>
                      <GuestBadge isGuest={isGuest} />
                      {!isGuest && <VerifiedBadge color={myBadgeColor} size="md" />}
                    </div>
                    {!isGuest && (userEmail || googleEmail) && (
                      <p className="text-xs text-neutral-400 truncate max-w-xs">
                        {userEmail || googleEmail}
                      </p>
                    )}
                    {isGuest && (
                      <p className="text-xs text-neutral-500 max-w-xs leading-relaxed">
                        {t(
                          'Je bent niet ingelogd. Zonder account: max. 3 tekstberichten en 1 min bellen per dag (geen media/audio).',
                          'You are not signed in. Guest limits: max 3 text messages and 1 min calling per day (no media/audio).',
                        )}
                      </p>
                    )}
                  </div>
                )}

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
                    <span>{isBusy ? t('Bezig...', 'Working...') : t('Profielfoto aanpassen', 'Change profile picture')}</span>
                  </button>

                  {avatarUrl && (
                    <button
                      type="button"
                      onClick={handleRemove}
                      disabled={isBusy}
                      className="w-full min-h-[42px] rounded-2xl border border-neutral-800/80 text-neutral-400 text-xs font-medium hover:text-white hover:bg-neutral-900 disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t('Profielfoto verwijderen', 'Remove profile picture')}</span>
                    </button>
                  )}
                </div>

                <form onSubmit={handleSaveName} className="w-full text-left">
                  <label
                    htmlFor="profile-name-input"
                    className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-2 px-1"
                  >
                    {t('Jouw naam', 'Your name')}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="profile-name-input"
                      type="text"
                      value={draftName}
                      onChange={(e) => {
                        setDraftName(e.target.value);
                        if (error) setError(null);
                        if (savedNotice) setSavedNotice(null);
                        if (nameFeedback) setNameFeedback(null);
                        if (nameError) onClearNameError();
                      }}
                      maxLength={28}
                      autoComplete="off"
                      placeholder={t('Jouw naam', 'Your name')}
                      className="flex-1 min-w-0 bg-neutral-950 sm:bg-black border border-neutral-800 focus:border-white rounded-2xl px-4 py-3 text-base text-white placeholder-neutral-600 outline-none transition-colors duration-150"
                    />
                    <button
                      type="submit"
                      disabled={!canSaveName}
                      className="shrink-0 h-[48px] px-4 rounded-2xl bg-white text-black text-sm font-semibold hover:bg-neutral-200 disabled:bg-neutral-900 disabled:text-neutral-600 transition-colors"
                    >
                      {t('Opslaan', 'Save')}
                    </button>
                  </div>
                  {(nameFeedback || nameError) && (
                    <p
                      className={`mt-2 px-1 text-xs ${
                        nameFeedback?.type === 'success' && !nameError
                          ? 'text-neutral-300'
                          : 'text-red-400'
                      }`}
                    >
                      {nameError || nameFeedback?.text}
                    </p>
                  )}
                </form>

                {!isGuest && onUpdateBio && (
                  <form
                    onSubmit={handleSaveBio}
                    className="w-full text-left pt-5 mt-5 border-t border-neutral-800/80"
                  >
                    <div className="flex items-center justify-between mb-2 px-1">
                      <label
                        htmlFor="profile-bio-input"
                        className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-500"
                      >
                        {t('Jouw bio', 'Your bio')}
                      </label>
                      <span className="text-[11px] tabular-nums text-neutral-600">
                        {draftBio.length}/160
                      </span>
                    </div>
                    <textarea
                      id="profile-bio-input"
                      value={draftBio}
                      onChange={(e) => {
                        setDraftBio(e.target.value);
                        if (error) setError(null);
                        if (savedNotice) setSavedNotice(null);
                      }}
                      maxLength={160}
                      rows={3}
                      placeholder={t('Vertel iets over jezelf...', 'Tell others about yourself...')}
                      className="w-full resize-none bg-neutral-950 sm:bg-black border border-neutral-800 focus:border-white rounded-2xl px-4 py-3 text-sm text-white placeholder-neutral-600 outline-none transition-colors duration-150"
                    />
                    <div className="mt-2 flex justify-end">
                      <button
                        type="submit"
                        disabled={!canSaveBio}
                        className="h-[42px] px-4 rounded-2xl bg-white text-black text-sm font-semibold hover:bg-neutral-200 disabled:bg-neutral-900 disabled:text-neutral-600 transition-colors"
                      >
                        {t('Opslaan', 'Save')}
                      </button>
                    </div>
                  </form>
                )}

                {!isGuest && onChangePassword && (
                  <form
                    onSubmit={handleSavePassword}
                    className="w-full text-left pt-5 mt-5 border-t border-neutral-800/80"
                  >
                    <div className="flex items-center justify-between mb-2 px-1">
                      <label
                        htmlFor="profile-new-password"
                        className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-500"
                      >
                        <Lock className="w-3 h-3" />
                        <span>
                          {hasPassword
                            ? t('Nieuw wachtwoord', 'New password')
                            : t('Wachtwoord instellen', 'Set password')}
                        </span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        className="inline-flex items-center gap-1 text-[11px] text-neutral-400 hover:text-white transition-colors"
                      >
                        {showPassword ? (
                          <>
                            <EyeOff className="w-3.5 h-3.5" />
                            <span>{t('Verberg', 'Hide')}</span>
                          </>
                        ) : (
                          <>
                            <Eye className="w-3.5 h-3.5" />
                            <span>{t('Toon', 'Show')}</span>
                          </>
                        )}
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        id="profile-new-password"
                        type={showPassword ? 'text' : 'password'}
                        value={newPassword}
                        onChange={(e) => {
                          setNewPassword(e.target.value);
                          if (error) setError(null);
                          if (savedNotice) setSavedNotice(null);
                        }}
                        autoComplete="new-password"
                        placeholder={t('Min. 8 tekens', 'Min. 8 characters')}
                        className="flex-1 min-w-0 bg-neutral-950 sm:bg-black border border-neutral-800 focus:border-white rounded-2xl px-4 py-3 text-base text-white placeholder-neutral-600 outline-none transition-colors duration-150"
                      />
                      <button
                        type="submit"
                        disabled={!canSavePassword}
                        className="shrink-0 h-[48px] px-4 rounded-2xl bg-white text-black text-sm font-semibold hover:bg-neutral-200 disabled:bg-neutral-900 disabled:text-neutral-600 transition-colors"
                      >
                        {t('Opslaan', 'Save')}
                      </button>
                    </div>
                  </form>
                )}

                {!isGuest && (onLinkGoogle || googleEmail) && (
                  <div className="w-full text-left pt-5 mt-5 border-t border-neutral-800/80">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-2 px-1">
                      {t('Google-account (optioneel)', 'Google account (optional)')}
                    </p>
                    {googleEmail ? (
                      <div className="flex items-center justify-between gap-2 rounded-2xl bg-black border border-neutral-800 px-3.5 py-2.5">
                        <span className="text-xs text-neutral-200 truncate">
                          {t(`Gekoppeld: ${googleEmail}`, `Linked: ${googleEmail}`)}
                        </span>
                        {onUnlinkGoogle && hasPassword && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              setError(null);
                              setSavedNotice(null);
                              setIsBusy(true);
                              try {
                                const res = await onUnlinkGoogle();
                                if (res.ok) {
                                  setSavedNotice(t('Google-account ontkoppeld.', 'Google account unlinked.'));
                                } else {
                                  setError(res.error || t('Ontkoppelen mislukt.', 'Failed to unlink.'));
                                }
                              } finally {
                                setIsBusy(false);
                              }
                            }}
                            className="px-2.5 py-1 rounded-xl text-[11px] font-medium bg-neutral-900 text-neutral-300 hover:text-white hover:bg-neutral-800 disabled:opacity-50 transition-colors shrink-0"
                          >
                            {t('Ontkoppelen', 'Unlink')}
                          </button>
                        )}
                      </div>
                    ) : (
                      onLinkGoogle && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setError(null);
                            setSavedNotice(null);
                            setIsBusy(true);
                            try {
                              const res = await onLinkGoogle();
                              if (res.ok) {
                                setSavedNotice(t('Google-account gekoppeld.', 'Google account linked.'));
                              } else {
                                setError(res.error || t('Koppelen mislukt.', 'Failed to link.'));
                              }
                            } finally {
                              setIsBusy(false);
                            }
                          }}
                          className="w-full min-h-[44px] rounded-2xl border border-neutral-800 bg-black text-neutral-200 hover:bg-neutral-900 hover:text-white disabled:opacity-50 transition-colors text-xs font-semibold flex items-center justify-center gap-2 px-4"
                        >
                          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                            <path
                              fill="#4285F4"
                              d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                            />
                            <path
                              fill="#34A853"
                              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                            />
                            <path
                              fill="#FBBC05"
                              d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                            />
                            <path
                              fill="#EA4335"
                              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                            />
                          </svg>
                          <span>{t('Google-account koppelen', 'Link Google account')}</span>
                        </button>
                      )
                    )}
                  </div>
                )}

                {blockedUsers.length > 0 && onUnblockPersonalUser && (
                  <div className="w-full text-left pt-5 mt-5 border-t border-neutral-800/80">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-2.5 px-1">
                      {t(
                        `Door jou geblokkeerd (${blockedUsers.length})`,
                        `Blocked by you (${blockedUsers.length})`,
                      )}
                    </p>
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {blockedUsers.map((blockedLower) => (
                        <div
                          key={blockedLower}
                          className="flex items-center justify-between gap-2 rounded-2xl bg-black border border-neutral-800/80 px-3.5 py-2"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <UserAvatar
                              name={blockedLower}
                              avatarUrl={profiles[blockedLower]}
                              size="xs"
                            />
                            <span className="text-xs font-medium text-neutral-200 truncate">
                              {blockedLower}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => void onUnblockPersonalUser(blockedLower)}
                            className="px-2.5 py-1 rounded-xl text-[11px] font-medium bg-neutral-900 text-neutral-300 hover:text-white hover:bg-neutral-800 transition-colors shrink-0"
                          >
                            {t('Deblokkeren', 'Unblock')}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="w-full text-left pt-5 mt-5 border-t border-neutral-800/80">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-2 px-1">
                    {t('Taal', 'Language')}
                  </p>
                  <div className="w-full rounded-2xl bg-black border border-neutral-800 px-3.5 py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-8 h-8 rounded-xl bg-neutral-900 border border-neutral-800 text-neutral-200 flex items-center justify-center shrink-0">
                        <Globe className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white">{t('Weergavetaal', 'Display language')}</p>
                        <p className="text-[11px] text-neutral-400 leading-relaxed mt-0.5">
                          {t(
                            'Standaard gebaseerd op je regio (Nederlands in Nederland, Engels daarbuiten).',
                            'Defaults to your region (Dutch in the Netherlands, English everywhere else).',
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 rounded-xl bg-neutral-900 border border-neutral-800 p-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setLanguage('nl')}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                          lang === 'nl'
                            ? 'bg-white text-black'
                            : 'text-neutral-400 hover:text-white'
                        }`}
                      >
                        NL
                      </button>
                      <button
                        type="button"
                        onClick={() => setLanguage('en')}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                          lang === 'en'
                            ? 'bg-white text-black'
                            : 'text-neutral-400 hover:text-white'
                        }`}
                      >
                        EN
                      </button>
                    </div>
                  </div>
                </div>

                <div className="w-full text-left pt-5 mt-5 border-t border-neutral-800/80">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-2 px-1">
                    {t('Meldingen', 'Notifications')}
                  </p>
                  <div className="w-full rounded-2xl bg-black border border-neutral-800 px-3.5 py-3 flex items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="mt-0.5 w-8 h-8 rounded-xl bg-neutral-900 border border-neutral-800 text-neutral-200 flex items-center justify-center shrink-0">
                        {publicChatNotifsEnabled ? (
                          <Bell className="w-4 h-4" />
                        ) : (
                          <BellOff className="w-4 h-4 text-neutral-400" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white">
                          {t('Publieke groepschat', 'Public group chat')}
                        </p>
                        <p className="text-[11px] text-neutral-400 leading-relaxed mt-0.5">
                          {t(
                            'Ontvang meldingen, oproepen en ongelezen bolletjes van de publieke groepschat.',
                            'Receive messages, calls, and unread badges from the public group chat.',
                          )}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={publicChatNotifsEnabled}
                      aria-label={t('Meldingen van de publieke groepschat', 'Public group chat notifications')}
                      onClick={() => setPublicChatNotifsEnabled(!publicChatNotifsEnabled)}
                      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${
                        publicChatNotifsEnabled
                          ? 'bg-white border-white'
                          : 'bg-neutral-900 border-neutral-700'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 rounded-full transition-transform duration-200 ${
                          publicChatNotifsEnabled
                            ? 'translate-x-6 bg-black'
                            : 'translate-x-1 bg-neutral-400'
                        }`}
                      />
                    </button>
                  </div>
                </div>

                <div className="w-full text-left pt-5 mt-5 border-t border-neutral-800/80">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-2 px-1">
                    {t('Dataverbruik', 'Data usage')}
                  </p>
                  <div className="w-full rounded-2xl bg-black border border-neutral-800 px-3.5 py-3 flex items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="mt-0.5 w-8 h-8 rounded-xl bg-neutral-900 border border-neutral-800 text-neutral-200 flex items-center justify-center shrink-0">
                        <Gauge className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white">
                          {t('Minder dataverbruik', 'Data Saver')}
                        </p>
                        <p className="text-[11px] text-neutral-400 leading-relaxed mt-0.5">
                          {t(
                            'Comprimeert en optimaliseert automatisch ontvangen foto’s, video’s, audio, bestanden en videobellen met zo min mogelijk kwaliteitsverlies.',
                            'Automatically compresses received photos, videos, audio, files, and video calls with minimal quality loss.',
                          )}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={dataSaverEnabled}
                      aria-label={t('Minder dataverbruik', 'Data Saver')}
                      onClick={() => setDataSaverEnabled(!dataSaverEnabled)}
                      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${
                        dataSaverEnabled
                          ? 'bg-white border-white'
                          : 'bg-neutral-900 border-neutral-700'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 rounded-full transition-transform duration-200 ${
                          dataSaverEnabled
                            ? 'translate-x-6 bg-black'
                            : 'translate-x-1 bg-neutral-400'
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {onOpenLegal && (
                  <div className="w-full pt-4 mt-4 border-t border-neutral-800/80 flex items-center justify-center gap-4 text-[11px] text-neutral-500">
                    <a
                      href="/privacy"
                      onClick={(e) => {
                        e.preventDefault();
                        onOpenLegal('privacy');
                      }}
                      className="hover:text-white underline underline-offset-2 transition-colors"
                    >
                      {t('Privacybeleid', 'Privacy Policy')}
                    </a>
                    <span aria-hidden="true">·</span>
                    <a
                      href="/algemene-voorwaarden"
                      onClick={(e) => {
                        e.preventDefault();
                        onOpenLegal('terms');
                      }}
                      className="hover:text-white underline underline-offset-2 transition-colors"
                    >
                      {t('Algemene voorwaarden', 'Terms of Service')}
                    </a>
                  </div>
                )}

                <div className="min-h-[24px] mt-3 flex items-center justify-center">
                  <AnimatePresence mode="wait">
                    {activeError ? (
                      <motion.p
                        key={activeError}
                        initial={{opacity: 0, y: -4}}
                        animate={{opacity: 1, y: 0}}
                        exit={{opacity: 0, y: -4}}
                        transition={{duration: 0.15}}
                        className="text-xs text-neutral-400"
                      >
                        {activeError}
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

                <div className="w-full pt-4 mt-2 border-t border-neutral-800/80">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      onClose();
                      void onLogout();
                    }}
                    className="w-full min-h-[46px] rounded-2xl border border-neutral-800 bg-black text-neutral-300 hover:text-white hover:bg-neutral-900 disabled:opacity-50 transition-colors duration-150 text-sm font-medium flex items-center justify-center gap-2"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>
                      {isGuest
                        ? t('Inloggen of account maken', 'Sign in or create account')
                        : t('Uitloggen', 'Sign out')}
                    </span>
                  </button>
                </div>
              </motion.div>
            )}

            {activeTab === 'reports' && canModerate && (
              <motion.div
                key="tab-reports"
                custom={tabDirection}
                initial={{opacity: 0, x: tabDirection * 14}}
                animate={{opacity: 1, x: 0}}
                exit={{opacity: 0, x: tabDirection * -14}}
                transition={TRANSITION_STEP_SWITCH}
                className="w-full text-left flex flex-col gap-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-neutral-400 tabular-nums">
                    {reports.length === 0
                      ? t('Geen openstaande meldingen', 'No open reports')
                      : `${reports.length} ${
                          reports.length === 1
                            ? t('melding', 'report')
                            : t('meldingen', 'reports')
                        }`}
                  </span>
                  {onFetchReports && (
                    <button
                      type="button"
                      onClick={() => void onFetchReports()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-neutral-900 border border-neutral-800 text-xs font-medium text-neutral-300 hover:text-white hover:bg-neutral-800 transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>{t('Vernieuwen', 'Refresh')}</span>
                    </button>
                  )}
                </div>

                {moderationMessage && (
                  <p className="text-xs text-neutral-300 bg-neutral-900/90 border border-neutral-800 rounded-xl px-3 py-2">
                    {moderationMessage}
                  </p>
                )}

                {reports.length === 0 ? (
                  <div className="rounded-2xl border border-neutral-800/80 bg-black/70 p-8 text-center">
                    <Flag className="w-6 h-6 text-neutral-600 mx-auto mb-2" />
                    <p className="text-sm font-medium text-neutral-300">
                      {t('Geen meldingen', 'No reports')}
                    </p>
                    <p className="text-xs text-neutral-500 mt-1">
                      {t(
                        'Als iemand een gebruiker meldt, verschijnt die melding hier.',
                        'When someone reports a user, it will appear here.',
                      )}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5 sm:max-h-[52vh] sm:overflow-y-auto pr-0.5">
                    {reports.map((report) => {
                      const targetLower = report.targetName.trim().toLowerCase();
                      const targetRecord = adminUsersMap.get(targetLower);
                      const isTargetBlocked = Boolean(targetRecord?.isBlocked);
                      const isTargetProtected = targetLower === 'mats' || targetLower === 'admin';
                      const isConfirmingDelete = confirmDeleteReportTarget === report.id;

                      return (
                        <div
                          key={report.id}
                          className="rounded-2xl border border-neutral-800/90 bg-black p-4 space-y-3"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                <span className="font-semibold text-neutral-300">
                                  {report.reporterName}
                                </span>
                                <VerifiedBadge
                                  color={getEffectiveBadgeColor(report.reporterName, verifiedBadges)}
                                  size="xs"
                                />
                                <span className="text-neutral-500">
                                  {t('heeft', 'reported')}
                                </span>
                                <span className="font-semibold text-white">
                                  {report.targetName}
                                </span>
                                <VerifiedBadge
                                  color={getEffectiveBadgeColor(report.targetName, verifiedBadges)}
                                  size="xs"
                                />
                                {lang === 'nl' && <span className="text-neutral-500">gemeld</span>}
                              </div>
                              <p className="text-[11px] text-neutral-500 mt-0.5 tabular-nums">
                                {formatReportDate(report.createdAt, locale)}
                                {isTargetBlocked ? t(' · Geblokkeerd', ' · Blocked') : ''}
                              </p>
                            </div>
                          </div>

                          <p className="text-xs sm:text-sm text-neutral-200 bg-neutral-900/70 rounded-xl px-3 py-2 break-words">
                            {report.reason}
                          </p>

                          <div className="flex flex-wrap items-center gap-2">
                            {!isTargetProtected && targetRecord && onBlockUser && (
                              <button
                                type="button"
                                disabled={Boolean(busyActionKey)}
                                onClick={() =>
                                  void handleBlockAction(report.targetName, !isTargetBlocked)
                                }
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition-colors ${
                                  isTargetBlocked
                                    ? 'bg-neutral-800 text-white hover:bg-neutral-700'
                                    : 'bg-neutral-900 border border-neutral-800 text-neutral-200 hover:bg-neutral-800'
                                }`}
                              >
                                {isTargetBlocked ? (
                                  <>
                                    <ShieldCheck className="w-3.5 h-3.5" />
                                    <span>{t('Deblokkeren', 'Unblock')}</span>
                                  </>
                                ) : (
                                  <>
                                    <ShieldBan className="w-3.5 h-3.5" />
                                    <span>{t('Blokkeren', 'Block')}</span>
                                  </>
                                )}
                              </button>
                            )}

                            {!isTargetProtected && targetRecord && onDeleteUser && (
                              isConfirmingDelete ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={Boolean(busyActionKey)}
                                    onClick={() => void handleDeleteUserAction(report.targetName)}
                                    className="px-3 py-1.5 rounded-xl bg-red-500 hover:bg-red-600 text-white text-xs font-semibold transition-colors"
                                  >
                                    {t('Bevestig verwijder', 'Confirm delete')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteReportTarget(null)}
                                    className="px-2.5 py-1.5 rounded-xl bg-neutral-900 text-neutral-400 hover:text-white text-xs transition-colors"
                                  >
                                    {t('Annuleer', 'Cancel')}
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteReportTarget(report.id)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-neutral-900 border border-neutral-800 text-xs font-medium text-red-400 hover:bg-red-500/15 transition-colors"
                                >
                                  <UserX className="w-3.5 h-3.5" />
                                  <span>{t('Gebruiker verwijderen', 'Delete user')}</span>
                                </button>
                              )
                            )}

                            {onDeleteReport && (
                              <button
                                type="button"
                                onClick={() => void onDeleteReport(report.id)}
                                className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>{t('Wissen', 'Dismiss')}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {unblockRequests.length > 0 && (
                  <div className="mt-6 space-y-3">
                    <h3 className="text-sm font-semibold text-white">
                      {t(
                        `Account openzetting aanvragen (${unblockRequests.length})`,
                        `Unblock requests (${unblockRequests.length})`,
                      )}
                    </h3>
                    <div className="space-y-2.5 sm:max-h-[42vh] sm:overflow-y-auto pr-0.5">
                      {unblockRequests.map((req) => {
                        const statusLabel =
                          req.status === 'approved'
                            ? t('Opengezet', 'Approved')
                            : req.status === 'rejected'
                              ? t('Geblokkeerd gebleven', 'Rejected')
                              : t('In afwachting', 'Pending');
                        const statusBadgeClass =
                          req.status === 'approved'
                            ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                            : req.status === 'rejected'
                              ? 'bg-red-500/15 text-red-400 border-red-500/30'
                              : 'bg-amber-500/15 text-amber-300 border-amber-500/30';

                        return (
                          <div
                            key={req.id}
                            className="rounded-2xl border border-neutral-800 bg-black p-4 space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="font-semibold text-white text-xs truncate">
                                  {req.username}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-full border text-[10px] font-medium shrink-0 ${statusBadgeClass}`}
                                >
                                  {statusLabel}
                                </span>
                              </div>
                              <span className="text-[10px] text-neutral-500 tabular-nums shrink-0">
                                {formatReportDate(req.createdAt, locale)}
                              </span>
                            </div>

                            <p className="text-xs text-neutral-300 bg-neutral-900 rounded-xl px-3 py-2 break-words">
                              {req.explanation}
                            </p>

                            {req.resolvedBy && req.resolvedAt && (
                              <p className="text-[11px] text-neutral-500 tabular-nums">
                                {t(
                                  `Beoordeeld door ${req.resolvedBy} · ${formatReportDate(req.resolvedAt, locale)}`,
                                  `Reviewed by ${req.resolvedBy} · ${formatReportDate(req.resolvedAt, locale)}`,
                                )}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-2">
                              {req.status !== 'approved' && onAdminUnblockUser && (
                                <button
                                  type="button"
                                  disabled={Boolean(busyActionKey)}
                                  onClick={async () => {
                                    setBusyActionKey(`approve-${req.id}`);
                                    setModerationMessage(null);
                                    try {
                                      const res = await onAdminUnblockUser(req.username);
                                      if (res.ok) {
                                        setModerationMessage(
                                          t(
                                            `Account van ${req.username} is weer opengezet.`,
                                            `${req.username}'s account has been unlocked.`,
                                          ),
                                        );
                                        if (onFetchUnblockRequests) void onFetchUnblockRequests();
                                      } else {
                                        setModerationMessage(res.error || t('Openzetten mislukt.', 'Failed to unlock.'));
                                      }
                                    } finally {
                                      setBusyActionKey(null);
                                    }
                                  }}
                                  className="px-3 py-1.5 rounded-xl bg-white text-black font-semibold text-xs hover:bg-neutral-200 disabled:opacity-50 transition-colors"
                                >
                                  {t('Account openzetten', 'Unlock account')}
                                </button>
                              )}

                              {req.status === 'pending' && onRejectUnblockRequest && (
                                <button
                                  type="button"
                                  disabled={Boolean(busyActionKey)}
                                  onClick={async () => {
                                    setBusyActionKey(`reject-${req.id}`);
                                    setModerationMessage(null);
                                    try {
                                      const res = await onRejectUnblockRequest(req.id);
                                      if (res.ok) {
                                        setModerationMessage(
                                          t(
                                            `Account van ${req.username} blijft geblokkeerd.`,
                                            `${req.username}'s account remains blocked.`,
                                          ),
                                        );
                                      } else {
                                        setModerationMessage(res.error || t('Afwijzen mislukt.', 'Failed to reject.'));
                                      }
                                    } finally {
                                      setBusyActionKey(null);
                                    }
                                  }}
                                  className="px-3 py-1.5 rounded-xl bg-neutral-900 border border-neutral-800 text-neutral-300 hover:text-white hover:bg-neutral-800 disabled:opacity-50 text-xs font-medium transition-colors"
                                >
                                  {t('Geblokkeerd houden', 'Keep blocked')}
                                </button>
                              )}

                              {onDeleteUnblockRequest && (
                                <button
                                  type="button"
                                  disabled={Boolean(busyActionKey)}
                                  onClick={() => void onDeleteUnblockRequest(req.id)}
                                  className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium text-neutral-500 hover:text-white hover:bg-neutral-900 disabled:opacity-50 transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>{t('Wissen', 'Delete')}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </motion.div>
            )}

            {activeTab === 'users' && (canVerifyUsers || canModerate) && (
              <motion.div
                key="tab-users"
                custom={tabDirection}
                initial={{opacity: 0, x: tabDirection * 14}}
                animate={{opacity: 1, x: 0}}
                exit={{opacity: 0, x: tabDirection * -14}}
                transition={TRANSITION_STEP_SWITCH}
                className="w-full text-left flex flex-col gap-3"
              >
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder={t('Zoek gebruiker...', 'Search user...')}
                      className="w-full bg-neutral-950 sm:bg-black border border-neutral-800 focus:border-white rounded-2xl pl-10 pr-4 py-2.5 text-base sm:text-sm text-white placeholder-neutral-600 outline-none transition-colors"
                    />
                  </div>
                  {onFetchAdminUsers && (
                    <button
                      type="button"
                      onClick={() => void onFetchAdminUsers()}
                      aria-label={t('Gebruikers vernieuwen', 'Refresh users')}
                      title={t('Vernieuwen', 'Refresh')}
                      className="h-[44px] sm:h-[42px] px-3 rounded-2xl bg-neutral-900 border border-neutral-800 text-neutral-300 hover:text-white hover:bg-neutral-800 transition-colors shrink-0 flex items-center justify-center"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {moderationMessage && (
                  <p className="text-xs text-neutral-300 bg-neutral-900/90 border border-neutral-800 rounded-xl px-3 py-2">
                    {moderationMessage}
                  </p>
                )}

                <div className="space-y-2.5 sm:max-h-[52vh] sm:overflow-y-auto pr-0.5">
                  {filteredAdminUsers.length === 0 ? (
                    <p className="text-xs text-neutral-500 text-center py-6">
                      {t('Geen gebruikers gevonden.', 'No users found.')}
                    </p>
                  ) : (
                    filteredAdminUsers.map((user) => {
                      const userLower = user.name.trim().toLowerCase();
                      const isTargetProtected = userLower === 'mats' || userLower === 'admin';
                      const effectiveVerified =
                        user.verifiedColor ?? getEffectiveBadgeColor(user.name, verifiedBadges);
                      const chosenColor: BadgeColor =
                        selectedColorsByUser[userLower] ?? effectiveVerified ?? 'blue';
                      const isConfirmingDelete = confirmDeleteUserKey === userLower;

                      return (
                        <div
                          key={userLower}
                          className="rounded-2xl border border-neutral-800/90 bg-black p-3.5 space-y-3"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <UserAvatar
                                name={user.name}
                                avatarUrl={user.avatarUrl || profiles[userLower]}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="text-sm font-semibold text-white truncate">
                                    {user.name}
                                  </span>
                                  <VerifiedBadge color={effectiveVerified} size="xs" />
                                </div>
                                <p className="text-[11px] text-neutral-500 tabular-nums">
                                  {user.online ? 'Online' : 'Offline'}
                                  {user.isBlocked
                                    ? typeof user.suspendedUntil === 'number' && user.suspendedUntil > Date.now()
                                      ? t(
                                          ` · Vastgezet tot ${formatReportDate(user.suspendedUntil, locale)}`,
                                          ` · Suspended until ${formatReportDate(user.suspendedUntil, locale)}`,
                                        )
                                      : t(' · Geblokkeerd', ' · Blocked')
                                    : ''}
                                  {user.isBuiltInVerified
                                    ? t(' · Standaard geverifieerd', ' · Default verified')
                                    : ''}
                                </p>
                              </div>
                            </div>

                            {canModerate && !isTargetProtected && (
                              <div className="flex items-center gap-1.5 shrink-0">
                                {onBlockUser && (
                                  <button
                                    type="button"
                                    disabled={Boolean(busyActionKey)}
                                    onClick={() =>
                                      void handleBlockAction(user.name, !user.isBlocked)
                                    }
                                    title={user.isBlocked ? t('Deblokkeren', 'Unblock') : t('Blokkeren', 'Block')}
                                    className={`px-2.5 py-1.5 rounded-xl text-xs font-medium transition-colors flex items-center gap-1 ${
                                      user.isBlocked
                                        ? 'bg-neutral-800 text-white hover:bg-neutral-700'
                                        : 'bg-neutral-900 border border-neutral-800 text-neutral-300 hover:text-white hover:bg-neutral-800'
                                    }`}
                                  >
                                    {user.isBlocked ? (
                                      <>
                                        <ShieldCheck className="w-3.5 h-3.5" />
                                        <span className="hidden sm:inline">{t('Deblokkeren', 'Unblock')}</span>
                                      </>
                                    ) : (
                                      <>
                                        <ShieldBan className="w-3.5 h-3.5" />
                                        <span className="hidden sm:inline">{t('Blokkeren', 'Block')}</span>
                                      </>
                                    )}
                                  </button>
                                )}

                                {onDeleteUser &&
                                  (isConfirmingDelete ? (
                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={Boolean(busyActionKey)}
                                        onClick={() => void handleDeleteUserAction(user.name)}
                                        aria-label={t(
                                          `${user.name} definitief verwijderen`,
                                          `Permanently delete ${user.name}`,
                                        )}
                                        title={t('Bevestigen', 'Confirm')}
                                        className="w-9 h-9 sm:w-7 sm:h-7 rounded-lg bg-red-500 hover:bg-red-600 text-white flex items-center justify-center transition-colors"
                                      >
                                        <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteUserKey(null)}
                                        aria-label={t('Annuleren', 'Cancel')}
                                        title={t('Annuleren', 'Cancel')}
                                        className="w-9 h-9 sm:w-7 sm:h-7 rounded-lg bg-neutral-900 text-neutral-400 hover:text-white flex items-center justify-center transition-colors"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteUserKey(userLower)}
                                      aria-label={t(`${user.name} verwijderen`, `Delete ${user.name}`)}
                                      title={t('Gebruiker verwijderen', 'Delete user')}
                                      className="p-2.5 sm:p-1.5 rounded-xl bg-neutral-900 border border-neutral-800 text-red-400 hover:bg-red-500/15 transition-colors"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  ))}
                              </div>
                            )}
                          </div>

                          {!user.isBuiltInVerified && onVerifyUser && (
                            <div className="pt-2.5 border-t border-neutral-900 flex flex-wrap items-center justify-between gap-2.5">
                              <div className="flex items-center gap-2 sm:gap-1.5 flex-wrap">
                                {BADGE_COLOR_OPTIONS.map((option) => {
                                  const isSelected = chosenColor === option.value;
                                  return (
                                    <button
                                      key={option.value}
                                      type="button"
                                      disabled={Boolean(busyActionKey)}
                                      onClick={() => {
                                        setSelectedColorsByUser((prev) => ({
                                          ...prev,
                                          [userLower]: option.value,
                                        }));
                                        if (effectiveVerified) {
                                          void handleVerifyAction(user, true, option.value);
                                        }
                                      }}
                                      aria-label={t(`Vinkje kleur ${option.label}`, `Badge color ${option.labelEn}`)}
                                      title={t(option.label, option.labelEn)}
                                      className={`w-7 h-7 sm:w-5 sm:h-5 rounded-full ${option.bgClass} transition-transform hover:scale-110 flex items-center justify-center ${
                                        isSelected
                                          ? 'ring-2 ring-white ring-offset-2 ring-offset-black'
                                          : 'opacity-75 hover:opacity-100'
                                      }`}
                                    >
                                      {isSelected && (
                                        <Check className={`w-3 h-3 sm:w-2.5 sm:h-2.5 ${option.textClass} stroke-[3.5]`} />
                                      )}
                                    </button>
                                  );
                                })}
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {effectiveVerified ? (
                                  <button
                                    type="button"
                                    disabled={Boolean(busyActionKey)}
                                    onClick={() =>
                                      void handleVerifyAction(user, false, chosenColor)
                                    }
                                    className="px-3.5 py-2 sm:px-3 sm:py-1.5 rounded-xl bg-neutral-900 border border-neutral-800 text-neutral-300 hover:text-white hover:bg-neutral-800 text-xs font-medium transition-colors"
                                  >
                                    {t('Ontverifiëren', 'Unverify')}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={Boolean(busyActionKey)}
                                    onClick={() =>
                                      void handleVerifyAction(user, true, chosenColor)
                                    }
                                    className="inline-flex items-center gap-1.5 px-3.5 py-2 sm:px-3 sm:py-1.5 rounded-xl bg-white text-black hover:bg-neutral-200 text-xs font-semibold transition-colors"
                                  >
                                    <BadgeCheck className="w-3.5 h-3.5" />
                                    <span>{t('Verifiëren', 'Verify')}</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </motion.div>
            )}
            </AnimatePresence>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
