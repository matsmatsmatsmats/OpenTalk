import {Check, Lock, LogOut, PanelLeftClose, Phone, Plus, Settings, Trash2, Users, X} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {useEffect, useState} from 'react';
import type {DmFreezeInfo} from '../hooks/useTalkChat.ts';
import {tr, useLanguage} from '../i18n/index.tsx';
import type {ActiveCallRoom, BadgeColor, ChatConversation} from '../types.ts';
import {optimizeMediaUrl, useDataSaver} from '../utils/dataSaver.ts';
import {
  TRANSITION_BACKDROP,
  TRANSITION_MICRO_CONTROL,
  TRANSITION_VIEW_CROSSFADE,
} from '../utils/motionPresets.ts';
import {usePublicChatNotifications} from '../utils/notifications.ts';
import {UserAvatar} from './UserAvatar.tsx';
import {getEffectiveBadgeColor, GuestBadge, VerifiedBadge} from './VerifiedBadge.tsx';

export function isChatGroup(chat: ChatConversation): boolean {
  if (chat.type === 'public') {
    return true;
  }
  const totalMembers = chat.participantNames?.length || chat.participants?.length || 2;
  return totalMembers > 2 || Boolean(chat.hasCustomName);
}

export function getChatDisplayName(chat: ChatConversation, currentSenderName: string): string {
  if (chat.type === 'public') {
    if (!chat.name || chat.name === 'De publieke groepschat') {
      return tr('De publieke groepschat', 'Public group chat');
    }
    return chat.name;
  }
  if (chat.hasCustomName && chat.name.trim()) {
    return chat.name.trim();
  }
  const currentLower = currentSenderName.trim().toLowerCase();
  if (Array.isArray(chat.participantNames) && chat.participantNames.length > 0) {
    const others = chat.participantNames.filter((p) => p.trim().toLowerCase() !== currentLower);
    if (others.length > 0) {
      return others.join(', ');
    }
    return chat.participantNames[0];
  }
  if (Array.isArray(chat.participants) && chat.participants.length > 0) {
    const others = chat.participants.filter((p) => p.trim().toLowerCase() !== currentLower);
    if (others.length > 0) {
      return others.join(', ');
    }
  }
  return chat.name;
}

function GroupAvatarCircle({avatarUrl, name}: {avatarUrl?: string; name: string}) {
  const [dataSaverEnabled] = useDataSaver();
  const effectiveUrl = avatarUrl ? optimizeMediaUrl(avatarUrl, dataSaverEnabled) : undefined;
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [effectiveUrl]);

  const showImage = Boolean(effectiveUrl && !imgFailed);

  return (
    <div className="w-9 h-9 rounded-full overflow-hidden bg-neutral-800 border border-neutral-700/80 text-white flex items-center justify-center shrink-0">
      {showImage ? (
        <img
          src={effectiveUrl}
          alt={name}
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <Users className="w-4 h-4" />
      )}
    </div>
  );
}

interface ChatsSidebarProps {
  chats: ChatConversation[];
  activeChatId: string;
  currentSenderName: string;
  isGuest?: boolean;
  myAvatarUrl?: string;
  unreadByChatId: Record<string, number>;
  typingByChatId?: Record<string, string[]>;
  callsByChatId?: Record<string, ActiveCallRoom>;
  profiles: Record<string, string>;
  guestUsers?: Record<string, boolean>;
  verifiedBadges?: Record<string, BadgeColor>;
  frozenDmByChatId?: Record<string, DmFreezeInfo>;
  onSelectChat: (chatId: string) => void;
  onOpenCreateChat: () => void;
  onOpenProfileSettings: () => void;
  onLogout: () => void;
  onDeleteChat: (chatId: string) => Promise<boolean> | boolean;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  isOpenDesktop?: boolean;
  onCloseDesktop?: () => void;
}

export function ChatsSidebar({
  chats,
  activeChatId,
  currentSenderName,
  isGuest = false,
  myAvatarUrl,
  unreadByChatId,
  typingByChatId = {},
  callsByChatId = {},
  profiles,
  guestUsers = {},
  verifiedBadges,
  frozenDmByChatId = {},
  onSelectChat,
  onOpenCreateChat,
  onOpenProfileSettings,
  onLogout,
  onDeleteChat,
  isOpenMobile,
  onCloseMobile,
  isOpenDesktop = true,
  onCloseDesktop,
}: ChatsSidebarProps) {
  const {t} = useLanguage();
  const [publicChatNotifsEnabled] = usePublicChatNotifications();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (!confirmDeleteId) {
      return;
    }
    const timer = window.setTimeout(() => {
      setConfirmDeleteId(null);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteId]);

  const handleConfirmDelete = async (chatId: string) => {
    if (deletingId) {
      return;
    }
    setDeletingId(chatId);
    try {
      await onDeleteChat(chatId);
    } finally {
      setDeletingId(null);
      setConfirmDeleteId(null);
    }
  };

  return (
    <>
      <AnimatePresence>
        {isOpenMobile && (
          <motion.div
            key="sidebar-mobile-scrim"
            initial={{opacity: 0}}
            animate={{opacity: 1}}
            exit={{opacity: 0}}
            transition={TRANSITION_BACKDROP}
            onClick={onCloseMobile}
            className="fixed inset-0 z-40 bg-black/75 backdrop-blur-xs md:hidden"
          />
        )}
      </AnimatePresence>

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-[min(86vw,20rem)] shrink-0 bg-neutral-950 border-r border-neutral-800/80 flex flex-col overflow-hidden transition-[transform,width,border-color,opacity,visibility] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] md:static md:translate-x-0 ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full'
        } ${
          isOpenDesktop
            ? 'md:w-72 md:opacity-100 md:visible'
            : 'md:w-0 md:border-r-0 md:opacity-0 md:invisible md:pointer-events-none'
        }`}
      >
        <div className="w-[min(86vw,20rem)] md:w-72 h-full flex flex-col shrink-0">
          <div className="relative z-10 flex items-center justify-between px-4 min-h-16 pt-[env(safe-area-inset-top)] md:pt-0 md:h-16 border-b border-neutral-800/80">
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src="/assets/aistudio/ot_logo_78940e0a.jpg"
                alt="Opentalk"
                draggable={false}
                loading="eager"
                decoding="sync"
                className="w-8 h-8 rounded-lg object-contain mix-blend-screen contrast-110 select-none shrink-0"
              />
              <span className="font-semibold text-sm tracking-wide text-neutral-200 truncate">Chats</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  onCloseMobile();
                  onOpenCreateChat();
                }}
                aria-label={t('Nieuwe chat toevoegen', 'New chat')}
                title={t('Nieuwe chat toevoegen', 'New chat')}
                className="w-11 h-11 md:w-9 md:h-9 flex items-center justify-center rounded-xl text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors"
              >
                <Plus className="w-5 h-5" />
              </button>
              {onCloseDesktop && (
                <button
                  type="button"
                  onClick={onCloseDesktop}
                  className="hidden md:flex w-9 h-9 items-center justify-center rounded-xl text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors"
                  aria-label={t('Zijbalk sluiten', 'Close sidebar')}
                  title={t('Zijbalk sluiten', 'Close sidebar')}
                >
                  <PanelLeftClose className="w-4.5 h-4.5" />
                </button>
              )}
              <button
                type="button"
                onClick={onCloseMobile}
                className="w-11 h-11 -mr-1.5 flex items-center justify-center rounded-xl text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors md:hidden"
                aria-label={t('Sluiten', 'Close')}
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

        <div className="relative z-10 flex-1 overflow-y-auto p-2.5 space-y-1">
          {chats.map((chat) => {
            const isActive = chat.id === activeChatId;
            const isPublic = chat.type === 'public';
            const displayName = getChatDisplayName(chat, currentSenderName);
            const rawUnreadCount = unreadByChatId[chat.id] ?? 0;
            const unreadCount = isPublic && !publicChatNotifsEnabled ? 0 : rawUnreadCount;
            const totalMembers = chat.participantNames?.length || chat.participants?.length || 2;
            const isMultiGroup = !isPublic && (totalMembers > 2 || Boolean(chat.hasCustomName));
            const isConfirming = confirmDeleteId === chat.id;
            const isDeleting = deletingId === chat.id;

            return (
              <div
                key={chat.id}
                className={`group/chat flex items-center gap-1 rounded-2xl text-sm transition-colors ${
                  isActive
                    ? 'bg-neutral-800 text-white font-medium'
                    : 'text-neutral-400 hover:text-neutral-200 hover:bg-neutral-900'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDeleteId(null);
                    onSelectChat(chat.id);
                    onCloseMobile();
                  }}
                  className="flex-1 min-w-0 flex items-center gap-3 pl-3 pr-1.5 py-3 md:py-2.5 text-left"
                >
                  {isPublic || isMultiGroup ? (
                    <GroupAvatarCircle avatarUrl={chat.avatarUrl} name={displayName} />
                  ) : (
                    <UserAvatar
                      name={displayName}
                      avatarUrl={profiles[displayName.trim().toLowerCase()]}
                      size="md"
                    />
                  )}
                  <div className="flex-1 min-w-0">
                    {(() => {
                      const partnerLower = displayName.trim().toLowerCase();
                      const dmIsGuest =
                        !isPublic &&
                        !isMultiGroup &&
                        Boolean(
                          guestUsers[partnerLower] ||
                            chat.guestParticipants?.includes(partnerLower),
                        );
                      return (
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="truncate">{displayName}</span>
                          <GuestBadge isGuest={dmIsGuest} />
                          {!isPublic && !isMultiGroup && !dmIsGuest && (
                            <VerifiedBadge
                              color={getEffectiveBadgeColor(displayName, verifiedBadges)}
                              size="xs"
                            />
                          )}
                          {unreadCount > 0 && !isActive && (
                            <span
                              aria-label={t(
                                `${unreadCount} ongelezen meldingen`,
                                `${unreadCount} unread messages`,
                              )}
                              className="min-w-[20px] h-5 px-1.5 rounded-full bg-red-500 text-white text-[11px] font-bold inline-flex items-center justify-center tabular-nums shrink-0"
                            >
                              {unreadCount > 99 ? '99+' : unreadCount}
                            </span>
                          )}
                        </div>
                      );
                    })()}
                    <div className="h-4 flex items-center text-[11px] truncate">
                      <AnimatePresence mode="wait" initial={false}>
                        {(() => {
                          const isFrozen = Boolean(frozenDmByChatId[chat.id]?.isFrozen);
                          if (isFrozen) {
                            return (
                              <motion.span
                                key="frozen-status"
                                initial={{opacity: 0, y: 3}}
                                animate={{opacity: 1, y: 0}}
                                exit={{opacity: 0, y: -3}}
                                transition={TRANSITION_VIEW_CROSSFADE}
                                className="inline-flex items-center gap-1 text-amber-400/90 font-medium truncate"
                              >
                                <Lock className="w-3 h-3 shrink-0" />
                                <span className="truncate">{t('Bevroren', 'Frozen')}</span>
                              </motion.span>
                            );
                          }
                          const typingNames = typingByChatId[chat.id] ?? [];
                          if (typingNames.length > 0) {
                            const label =
                              typingNames.length === 1
                                ? t(`${typingNames[0]} typt...`, `${typingNames[0]} is typing...`)
                                : t(
                                    `${typingNames.length} mensen typen...`,
                                    `${typingNames.length} people typing...`,
                                  );
                            return (
                              <motion.span
                                key="typing-status"
                                initial={{opacity: 0, y: 3}}
                                animate={{opacity: 1, y: 0}}
                                exit={{opacity: 0, y: -3}}
                                transition={TRANSITION_MICRO_CONTROL}
                                className="inline-flex items-center gap-1.5 text-neutral-300 font-medium truncate"
                              >
                                <span className="truncate">{label}</span>
                              </motion.span>
                            );
                          }
                          const staticLabel = isPublic
                            ? t('Openbare chat', 'Public chat')
                            : isMultiGroup
                              ? t(`Groepschat · ${totalMembers} leden`, `Group chat · ${totalMembers} members`)
                              : t('Privéchat', 'Private chat');
                          return (
                            <motion.span
                              key="static-status"
                              initial={{opacity: 0, y: 3}}
                              animate={{opacity: 1, y: 0}}
                              exit={{opacity: 0, y: -3}}
                              transition={TRANSITION_VIEW_CROSSFADE}
                              className="text-neutral-500 truncate"
                            >
                              {staticLabel}
                            </motion.span>
                          );
                        })()}
                      </AnimatePresence>
                    </div>
                  </div>
                  {Boolean(callsByChatId[chat.id]?.participants.length) &&
                    (!isPublic || publicChatNotifsEnabled) &&
                    !frozenDmByChatId[chat.id]?.isFrozen &&
                    !isConfirming && (
                    <span
                      title={t('Actief gesprek', 'Active call')}
                      className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0"
                    >
                      <Phone className="w-3.5 h-3.5" />
                    </span>
                  )}
                </button>

                {!isPublic && (
                  <div className="flex items-center pr-2 shrink-0">
                    <AnimatePresence mode="wait" initial={false}>
                      {isConfirming ? (
                        <motion.div
                          key="confirm-delete-chat"
                          initial={{opacity: 0, scale: 0.92, x: 4}}
                          animate={{opacity: 1, scale: 1, x: 0}}
                          exit={{opacity: 0, scale: 0.92, x: 4}}
                          transition={TRANSITION_MICRO_CONTROL}
                          className="flex items-center gap-1"
                        >
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleConfirmDelete(chat.id);
                            }}
                            aria-label={t('Verwijderen bevestigen', 'Confirm delete')}
                            title={t('Bevestigen', 'Confirm')}
                            className="w-9 h-9 md:w-7 md:h-7 rounded-lg bg-white text-black hover:bg-neutral-200 flex items-center justify-center transition-colors disabled:opacity-50"
                          >
                            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                          </button>
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteId(null);
                            }}
                            aria-label={t('Annuleren', 'Cancel')}
                            title={t('Annuleren', 'Cancel')}
                            className="w-9 h-9 md:w-7 md:h-7 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 flex items-center justify-center transition-colors"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </motion.div>
                      ) : (
                        <motion.button
                          key="trigger-delete-chat"
                          initial={{opacity: 0}}
                          animate={{opacity: 1}}
                          exit={{opacity: 0}}
                          transition={TRANSITION_MICRO_CONTROL}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteId(chat.id);
                          }}
                          aria-label={t(`${displayName} verwijderen`, `Delete ${displayName}`)}
                          title={t('Chat verwijderen', 'Delete chat')}
                          className="w-9 h-9 md:w-7 md:h-7 rounded-lg flex items-center justify-center text-neutral-500 hover:text-white hover:bg-neutral-800 transition-all opacity-100 md:opacity-0 md:group-hover/chat:opacity-100 focus:opacity-100"
                        >
                          <Trash2 className="w-4 h-4 md:w-3.5 md:h-3.5" />
                        </motion.button>
                      )}
                    </AnimatePresence>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="relative z-10 px-2.5 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] md:pb-2.5 border-t border-neutral-800/80 flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              onCloseMobile();
              onOpenProfileSettings();
            }}
            aria-label={t('Instellingen', 'Settings')}
            title={t('Instellingen', 'Settings')}
            className="flex-1 min-w-0 flex items-center gap-3 px-3 py-2.5 rounded-2xl text-sm text-neutral-300 hover:text-white hover:bg-neutral-900 transition-colors"
          >
            <UserAvatar name={currentSenderName || '?'} avatarUrl={myAvatarUrl} size="sm" />
            <div className="flex-1 min-w-0 text-left">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-medium truncate">
                  {currentSenderName || t('Niet ingelogd', 'Not signed in')}
                </span>
                <GuestBadge isGuest={isGuest} />
                {currentSenderName && !isGuest && (
                  <VerifiedBadge
                    color={getEffectiveBadgeColor(currentSenderName, verifiedBadges)}
                    size="xs"
                  />
                )}
              </div>
              <div className="text-[11px] text-neutral-500 truncate">{t('Instellingen', 'Settings')}</div>
            </div>
            <Settings className="w-4 h-4 text-neutral-400 shrink-0" />
          </button>

          {currentSenderName && (
            <button
              type="button"
              onClick={() => {
                onCloseMobile();
                onLogout();
              }}
              aria-label={
                isGuest
                  ? t('Inloggen of account maken', 'Sign in or create account')
                  : t('Uitloggen', 'Sign out')
              }
              title={
                isGuest
                  ? t('Inloggen of account maken', 'Sign in or create account')
                  : t('Uitloggen', 'Sign out')
              }
              className="min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 flex items-center justify-center p-2.5 rounded-2xl text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
        </div>
      </aside>
    </>
  );
}
