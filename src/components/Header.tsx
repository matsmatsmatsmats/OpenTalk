import {Flag, Lock, Menu, MoreVertical, PanelLeftOpen} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {useLanguage} from '../i18n/index.tsx';
import type {BadgeColor} from '../types.ts';
import {EASE_APERTURE, TRANSITION_MICRO_CONTROL, TRANSITION_VIEW_CROSSFADE} from '../utils/motionPresets.ts';
import {GuestBadge, VerifiedBadge} from './VerifiedBadge.tsx';

interface HeaderProps {
  onlineCount: number;
  isConnected: boolean;
  activeChatTitle?: string;
  activeChatBadgeColor?: BadgeColor | null;
  activeChatIsGuest?: boolean;
  dmPartnerName?: string | null;
  isGroupChat?: boolean;
  isDmFrozen?: boolean;
  isDesktopSidebarOpen?: boolean;
  onToggleMobileSidebar?: () => void;
  onToggleDesktopSidebar?: () => void;
  onOpenGroupSettings?: () => void;
  onReportUser?: (targetName: string) => void;
}

export function Header({
  onlineCount,
  isConnected,
  activeChatTitle,
  activeChatBadgeColor = null,
  activeChatIsGuest = false,
  dmPartnerName = null,
  isGroupChat = false,
  isDmFrozen = false,
  isDesktopSidebarOpen = true,
  onToggleMobileSidebar,
  onToggleDesktopSidebar,
  onOpenGroupSettings,
  onReportUser,
}: HeaderProps) {
  const {t} = useLanguage();
  const dmLower = dmPartnerName?.trim().toLowerCase() ?? '';
  const canReportDmPartner = Boolean(
    !isGroupChat && dmPartnerName && onReportUser && dmLower !== 'mats' && dmLower !== 'admin',
  );
  const onlineText = isConnected ? `${onlineCount} online` : t('Verbinden...', 'Connecting...');

  return (
    <motion.header
      initial={{opacity: 0, y: -10}}
      animate={{opacity: 1, y: 0}}
      transition={{duration: 0.28, ease: EASE_APERTURE}}
      className="relative flex-none min-h-[112px] md:min-h-0 md:h-28 pt-[max(1.25rem,calc(env(safe-area-inset-top)+0.5rem))] md:pt-7 pb-2.5 md:pb-2 px-4 sm:px-8 lg:px-12 bg-black flex items-center justify-between gap-2 sm:gap-4 z-20"
    >
      <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-[44px] md:min-w-[84px] overflow-hidden">
        {onToggleMobileSidebar && (
          <button
            type="button"
            onClick={onToggleMobileSidebar}
            aria-label={t('Chats openen', 'Open chats')}
            title={t('Chats openen', 'Open chats')}
            className="w-11 h-11 -ml-2 rounded-xl flex items-center justify-center text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors md:hidden shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>
        )}
        {onToggleDesktopSidebar && !isDesktopSidebarOpen && (
          <button
            type="button"
            onClick={onToggleDesktopSidebar}
            aria-label={t('Zijbalk openen', 'Open sidebar')}
            title={t('Zijbalk openen', 'Open sidebar')}
            className="hidden md:flex w-9 h-9 rounded-xl items-center justify-center text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors shrink-0"
          >
            <PanelLeftOpen className="w-4.5 h-4.5" />
          </button>
        )}
        <div className="hidden md:block">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={onlineText}
              initial={{opacity: 0, y: 6}}
              animate={{opacity: 1, y: 0}}
              exit={{opacity: 0, y: -6}}
              transition={{duration: 0.18, ease: [0.16, 1, 0.3, 1]}}
              className="text-xs font-medium text-neutral-400 tabular-nums whitespace-nowrap shrink-0"
            >
              {onlineText}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      <motion.div
        initial={{opacity: 0, y: -5}}
        animate={{opacity: 1, y: 0}}
        transition={{duration: 0.24, ease: EASE_APERTURE}}
        className="absolute left-1/2 -translate-x-1/2 mt-1 md:mt-0 flex flex-col items-center text-center select-none pointer-events-none"
      >
        <h1 className="w-[172px] h-[44px] sm:w-[220px] sm:h-[56px] overflow-hidden flex items-center justify-center">
          <img
            src="/assets/aistudio/logo-optimized.jpg"
            alt="Opentalk"
            draggable={false}
            loading="eager"
            decoding="sync"
            className="w-full h-full object-contain object-center contrast-110 mix-blend-screen select-none"
          />
        </h1>
        <AnimatePresence mode="wait" initial={false}>
          {activeChatTitle && (
            <motion.span
              key={activeChatTitle}
              initial={{opacity: 0, y: 4}}
              animate={{opacity: 1, y: 0}}
              exit={{opacity: 0, y: -4}}
              transition={TRANSITION_VIEW_CROSSFADE}
              className="mt-0.5 inline-flex items-center gap-1.5 text-[11px] font-medium text-neutral-500 whitespace-nowrap max-w-[calc(100vw-8.5rem)] sm:max-w-[320px]"
            >
              <span className="truncate">{activeChatTitle}</span>
              {!isGroupChat && <GuestBadge isGuest={activeChatIsGuest} />}
              {!isGroupChat && !activeChatIsGuest && activeChatBadgeColor && (
                <VerifiedBadge color={activeChatBadgeColor} size="xs" />
              )}
              {isDmFrozen && (
                <span
                  title={t('Chat bevroren', 'Chat frozen')}
                  className="inline-flex items-center gap-0.5 text-amber-400"
                >
                  <Lock className="w-3 h-3" />
                </span>
              )}
            </motion.span>
          )}
        </AnimatePresence>
        <div className="md:hidden mt-0.5">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={onlineText}
              initial={{opacity: 0, y: 4}}
              animate={{opacity: 1, y: 0}}
              exit={{opacity: 0, y: -4}}
              transition={TRANSITION_MICRO_CONTROL}
              className="text-[11px] font-medium text-neutral-400 tabular-nums whitespace-nowrap text-center"
            >
              {onlineText}
            </motion.div>
          </AnimatePresence>
        </div>
      </motion.div>

      <div className="relative flex items-center justify-end min-w-[44px] md:min-w-[84px] shrink-0">
        {isGroupChat && onOpenGroupSettings ? (
          <button
            type="button"
            onClick={onOpenGroupSettings}
            aria-label={t('Groepsinstellingen', 'Group settings')}
            title={t('Groepsnaam en profielfoto aanpassen', 'Edit group name and photo')}
            className="w-11 h-11 sm:w-9 sm:h-9 -mr-1.5 sm:mr-0 rounded-xl flex items-center justify-center text-neutral-400 hover:text-white hover:bg-neutral-900 transition-colors shrink-0"
          >
            <MoreVertical className="w-5 h-5" />
          </button>
        ) : canReportDmPartner && dmPartnerName && onReportUser ? (
          <button
            type="button"
            onClick={() => onReportUser(dmPartnerName)}
            aria-label={t(`${dmPartnerName} melden`, `Report ${dmPartnerName}`)}
            title={t(`${dmPartnerName} melden`, `Report ${dmPartnerName}`)}
            className="w-11 h-11 sm:w-9 sm:h-9 -mr-1.5 sm:mr-0 rounded-xl flex items-center justify-center text-neutral-500 hover:text-white hover:bg-neutral-900 transition-colors shrink-0"
          >
            <Flag className="w-4 h-4" />
          </button>
        ) : null}
      </div>
    </motion.header>
  );
}
