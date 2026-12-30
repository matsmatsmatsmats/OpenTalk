import {ArrowLeft, Eye, EyeOff, Mail} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {type FormEvent, useEffect, useRef, useState} from 'react';
import type {
  BlockedAccountInfo,
  PendingEmailChallenge,
  PendingGoogleSetup,
} from '../hooks/useTalkChat.ts';
import {useLanguage} from '../i18n/index.tsx';
import {
  TRANSITION_BACKDROP,
  TRANSITION_MICRO_CONTROL,
  TRANSITION_MODAL_DIALOG,
  TRANSITION_STEP_SWITCH,
  TRANSITION_VIEW_CROSSFADE,
} from '../utils/motionPresets.ts';
import {UserAvatar} from './UserAvatar.tsx';

type AuthMode = 'login' | 'register';

interface NamePromptProps {
  open: boolean;
  isSubmitting: boolean;
  errorMessage: string | null;
  blockedAccount: BlockedAccountInfo | null;
  pendingGoogleSetup: PendingGoogleSetup | null;
  pendingEmailChallenge: PendingEmailChallenge | null;
  onClearError: () => void;
  onClearBlockedAccount: () => void;
  onRequestAuthCode: (
    purpose: AuthMode,
    username: string,
    email: string,
    password: string,
  ) => Promise<{ok: boolean; error?: string}>;
  onVerifyAuthCode: (code: string) => Promise<{ok: boolean; error?: string}>;
  onResendAuthCode: () => Promise<{ok: boolean; error?: string}>;
  onCancelEmailChallenge: () => void;
  onContinueAsGuest: (username?: string) => Promise<{ok: boolean; error?: string}>;
  onGoogleSignIn: () => Promise<{ok: boolean; error?: string}>;
  onCompleteGoogleSignup: (username: string) => Promise<{ok: boolean; error?: string}>;
  onCancelGoogleSignup: () => void;
  onOpenLegal?: (type: 'privacy' | 'terms') => void;
  onUserInteractForNotifications?: () => void;
}

const EMAIL_FORMAT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function GoogleGlyph() {
  return (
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
  );
}

export function NamePrompt({
  open,
  isSubmitting,
  errorMessage,
  blockedAccount,
  pendingGoogleSetup,
  pendingEmailChallenge,
  onClearError,
  onClearBlockedAccount,
  onRequestAuthCode,
  onVerifyAuthCode,
  onResendAuthCode,
  onCancelEmailChallenge,
  onContinueAsGuest,
  onGoogleSignIn,
  onCompleteGoogleSignup,
  onCancelGoogleSignup,
  onOpenLegal,
  onUserInteractForNotifications,
}: NamePromptProps) {
  const {t, lang, setLanguage, locale} = useLanguage();
  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [resendSecondsLeft, setResendSecondsLeft] = useState(0);
  const [googleUsername, setGoogleUsername] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [unblockUsername, setUnblockUsername] = useState('');
  const [unblockExplanation, setUnblockExplanation] = useState('');
  const [unblockSubmitted, setUnblockSubmitted] = useState(false);
  const [unblockSubmitting, setUnblockSubmitting] = useState(false);
  const [unblockError, setUnblockError] = useState<string | null>(null);

  useEffect(() => {
    if (blockedAccount) {
      setUnblockUsername(blockedAccount.username || '');
      setUnblockExplanation('');
      setUnblockSubmitted(false);
      setUnblockError(null);
      setLocalError(null);
    } else {
      setUnblockUsername('');
      setUnblockExplanation('');
      setUnblockSubmitted(false);
      setUnblockError(null);
    }
  }, [blockedAccount]);

  const inputRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const googleNameRef = useRef<HTMLInputElement>(null);
  const unblockExplanationRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) {
      setPassword('');
      setVerificationCode('');
      setShowPassword(false);
      setLocalError(null);
      return;
    }
    const timer = window.setTimeout(() => {
      if (pendingGoogleSetup) {
        googleNameRef.current?.focus();
      } else if (pendingEmailChallenge) {
        codeInputRef.current?.focus();
      } else {
        inputRef.current?.focus();
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open, pendingEmailChallenge, pendingGoogleSetup]);

  useEffect(() => {
    if (pendingGoogleSetup) {
      setGoogleUsername(pendingGoogleSetup.suggestedName || '');
      setLocalError(null);
    }
  }, [pendingGoogleSetup]);

  useEffect(() => {
    if (!pendingEmailChallenge) {
      setVerificationCode('');
      setResendSecondsLeft(0);
      return;
    }
    setVerificationCode('');
    setLocalError(null);
    const updateRemaining = () => {
      const diffSec = Math.max(
        0,
        Math.ceil((pendingEmailChallenge.resendAvailableAt - Date.now()) / 1000),
      );
      setResendSecondsLeft(diffSec);
    };
    updateRemaining();
    const intervalId = window.setInterval(updateRemaining, 500);
    return () => window.clearInterval(intervalId);
  }, [pendingEmailChallenge]);

  const switchMode = (nextMode: AuthMode) => {
    if (nextMode === mode || isSubmitting) {
      return;
    }
    setMode(nextMode);
    setLocalError(null);
    onClearError();
    window.setTimeout(() => {
      inputRef.current?.focus();
    }, 20);
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSubmitting) {
      return;
    }
    const cleaned = name.replace(/\s+/g, ' ').trim();
    const cleanedEmail = email.trim().toLowerCase();
    if (!cleaned) {
      setLocalError(t('Vul een naam in om door te gaan.', 'Please enter a name to continue.'));
      inputRef.current?.focus();
      return;
    }
    if (!cleanedEmail || !EMAIL_FORMAT_RE.test(cleanedEmail)) {
      setLocalError(t('Vul een geldig e-mailadres in.', 'Please enter a valid email address.'));
      emailRef.current?.focus();
      return;
    }
    if (!password) {
      setLocalError(t('Vul een wachtwoord in.', 'Please enter a password.'));
      passwordRef.current?.focus();
      return;
    }
    if (mode === 'register' && password.length < 8) {
      setLocalError(
        t('Wachtwoord moet minimaal 8 tekens lang zijn.', 'Password must be at least 8 characters long.'),
      );
      passwordRef.current?.focus();
      return;
    }
    setLocalError(null);
    onUserInteractForNotifications?.();
    await onRequestAuthCode(mode, cleaned, cleanedEmail, password);
  };

  const handleVerifyCodeSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSubmitting || !pendingEmailChallenge) {
      return;
    }
    const cleanCode = verificationCode.replace(/\D/g, '').slice(0, 6);
    if (cleanCode.length !== 6) {
      setLocalError(
        t(
          'Vul de 6-cijferige verificatiecode uit je e-mail in.',
          'Please enter the 6-digit verification code from your email.',
        ),
      );
      codeInputRef.current?.focus();
      return;
    }
    setLocalError(null);
    onUserInteractForNotifications?.();
    await onVerifyAuthCode(cleanCode);
  };

  const handleGoogleClick = async () => {
    if (isSubmitting) {
      return;
    }
    setLocalError(null);
    onClearError();
    onUserInteractForNotifications?.();
    await onGoogleSignIn();
  };

  const handleContinueAsGuestClick = async () => {
    if (isSubmitting) {
      return;
    }
    setLocalError(null);
    onClearError();
    onUserInteractForNotifications?.();
    const cleaned = name.replace(/\s+/g, ' ').trim();
    await onContinueAsGuest(cleaned || undefined);
  };

  const handleGoogleUsernameSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSubmitting) {
      return;
    }
    const cleaned = googleUsername.replace(/\s+/g, ' ').trim();
    if (!cleaned) {
      setLocalError(
        t('Kies een gebruikersnaam om door te gaan.', 'Please choose a username to continue.'),
      );
      googleNameRef.current?.focus();
      return;
    }
    setLocalError(null);
    onUserInteractForNotifications?.();
    await onCompleteGoogleSignup(cleaned);
  };

  const activeError = localError || errorMessage;
  const canSubmit =
    name.trim().length > 0 &&
    email.trim().length > 0 &&
    password.length > 0 &&
    !isSubmitting;
  const canSubmitCode = verificationCode.length === 6 && !isSubmitting;
  const canSubmitGoogleName = googleUsername.trim().length > 0 && !isSubmitting;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="name-prompt-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="name-prompt-title"
          initial={{opacity: 0}}
          animate={{opacity: 1}}
          exit={{opacity: 0}}
          transition={TRANSITION_BACKDROP}
          className="fixed inset-0 z-50 bg-black sm:bg-black/85 sm:backdrop-blur-md flex items-center justify-center p-0 sm:p-6 overflow-y-auto sm:overflow-visible"
        >
          <AnimatePresence mode="wait" initial={false}>
            {blockedAccount ? (
              <motion.form
                key="unblock-request-step"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (unblockSubmitting) {
                    return;
                  }
                  const targetUsername = (blockedAccount.username || unblockUsername).trim();
                  if (!targetUsername) {
                    setUnblockError(t('Vul je gebruikersnaam in.', 'Please enter your username.'));
                    return;
                  }
                  if (!unblockExplanation.trim()) {
                    setUnblockError(
                      t(
                        'Vul een uitleg in om een aanvraag te sturen.',
                        'Please enter an explanation to send a request.',
                      ),
                    );
                    unblockExplanationRef.current?.focus();
                    return;
                  }
                  setUnblockSubmitting(true);
                  setUnblockError(null);
                  try {
                    const res = await fetch('/api/users/unblock-request', {
                      method: 'POST',
                      headers: {'Content-Type': 'application/json'},
                      body: JSON.stringify({
                        username: targetUsername,
                        explanation: unblockExplanation.trim(),
                      }),
                    });
                    const data = (await res.json().catch(() => ({}))) as {error?: string};
                    if (!res.ok) {
                      setUnblockError(data.error || t('Verzenden mislukt.', 'Failed to send request.'));
                    } else {
                      setUnblockSubmitted(true);
                    }
                  } catch {
                    setUnblockError(t('Verbindingsfout bij verzenden.', 'Connection error while sending.'));
                  } finally {
                    setUnblockSubmitting(false);
                  }
                }}
                initial={{opacity: 0, scale: 0.965, y: 12}}
                animate={{opacity: 1, scale: 1, y: 0}}
                exit={{opacity: 0, x: -16, scale: 0.985}}
                transition={TRANSITION_MODAL_DIALOG}
                className="w-full min-h-dvh sm:min-h-0 sm:max-w-md rounded-none sm:rounded-3xl border-0 sm:border border-neutral-800 bg-black sm:bg-neutral-950 px-6 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] sm:p-9 shadow-none sm:shadow-2xl flex flex-col items-center justify-center text-center"
              >
                <div className="w-[144px] h-[44px] sm:w-[160px] sm:h-[48px] overflow-hidden mb-3 flex items-center justify-center select-none pointer-events-none">
                  <img
                    src="/assets/aistudio/logo-optimized.jpg"
                    alt="Opentalk"
                    draggable={false}
                    loading="eager"
                    decoding="sync"
                    className="w-full h-full object-contain object-center contrast-110 mix-blend-screen select-none"
                  />
                </div>

                <h2 id="name-prompt-title" className="text-2xl sm:text-3xl font-bold tracking-tight text-white mb-2">
                  {t('Je account is vastgezet', 'Your account is suspended')}
                </h2>
                <p className="text-sm text-neutral-400 mb-3 leading-relaxed">
                  {t(
                    'Je account is voor 7 dagen vastgezet na meerdere meldingen tegen je account.',
                    'Your account has been suspended for 7 days following multiple reports.',
                  )}
                </p>
                {typeof blockedAccount.suspendedUntil === 'number' && blockedAccount.suspendedUntil > Date.now() && (
                  <p className="text-xs text-neutral-500 mb-5 tabular-nums">
                    {t('Vastgezet tot ', 'Suspended until ')}
                    {new Date(blockedAccount.suspendedUntil).toLocaleString(locale, {
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                    .
                  </p>
                )}

                {unblockSubmitted ? (
                  <div className="w-full space-y-3 py-2">
                    <p className="text-xs text-emerald-400 bg-emerald-950/40 border border-emerald-900/50 rounded-2xl p-4">
                      {t(
                        'Je aanvraag is succesvol verzonden naar de eigenaar. Je kunt wachten op goedkeuring of doorgaan zonder account.',
                        'Your appeal has been sent to the owner. You can wait for approval or continue without an account.',
                      )}
                    </p>
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={async () => {
                        await onContinueAsGuest();
                      }}
                      className="w-full min-h-[48px] rounded-2xl border border-neutral-800 bg-transparent text-neutral-300 hover:bg-neutral-900 hover:text-white transition-colors text-sm font-medium"
                    >
                      {t('Doorgaan zonder account', 'Continue without account')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUnblockSubmitted(false);
                        onClearBlockedAccount();
                      }}
                      className="w-full min-h-[42px] rounded-2xl bg-white text-black text-sm font-semibold hover:bg-neutral-200 transition-colors"
                    >
                      {t('Terug naar inloggen', 'Back to sign in')}
                    </button>
                  </div>
                ) : (
                  <div className="w-full space-y-3.5 text-left">
                    {blockedAccount.username ? (
                      <div className="w-full rounded-2xl border border-neutral-800/80 bg-black px-4 py-2.5 flex items-center justify-between gap-2">
                        <span className="text-xs text-neutral-500">{t('Account', 'Account')}</span>
                        <span className="text-sm font-semibold text-white truncate">
                          {blockedAccount.username}
                        </span>
                      </div>
                    ) : (
                      <div>
                        <label className="block text-xs font-medium text-neutral-400 mb-1">
                          {t('Gebruikersnaam', 'Username')}
                        </label>
                        <input
                          type="text"
                          value={unblockUsername}
                          onChange={(e) => setUnblockUsername(e.target.value)}
                          maxLength={28}
                          placeholder={t('Jouw gebruikersnaam', 'Your username')}
                          className="w-full bg-black border border-neutral-800 focus:border-white rounded-2xl px-4 py-3 text-sm text-white placeholder-neutral-600 outline-none transition-colors"
                        />
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={unblockSubmitting}
                      className="w-full min-h-[52px] rounded-2xl bg-white text-black text-base font-semibold hover:bg-neutral-200 disabled:bg-neutral-900 disabled:text-neutral-600 transition-colors duration-150"
                    >
                      {unblockSubmitting
                        ? t('Verzenden...', 'Sending...')
                        : t('Account openzetting aanvragen', 'Request unblock')}
                    </button>

                    <div>
                      <label
                        htmlFor="unblock-explanation-input"
                        className="block text-xs font-medium text-neutral-400 mb-1"
                      >
                        {t('Uitleg (vereist)', 'Explanation (required)')}
                      </label>
                      <textarea
                        id="unblock-explanation-input"
                        ref={unblockExplanationRef}
                        required
                        value={unblockExplanation}
                        onChange={(e) => {
                          setUnblockExplanation(e.target.value);
                          if (unblockError) {
                            setUnblockError(null);
                          }
                        }}
                        rows={3}
                        maxLength={500}
                        placeholder={t(
                          'Waarom moet je account weer opengezet worden?',
                          'Why should your account be unlocked?',
                        )}
                        className="w-full bg-black border border-neutral-800 focus:border-white rounded-2xl px-4 py-3 text-sm text-white placeholder-neutral-600 outline-none transition-colors resize-none"
                      />
                    </div>

                    {unblockError && (
                      <p className="text-xs text-red-400 text-center">{unblockError}</p>
                    )}

                    <button
                      type="button"
                      disabled={unblockSubmitting || isSubmitting}
                      onClick={async () => {
                        await onContinueAsGuest();
                      }}
                      className="w-full min-h-[46px] rounded-2xl border border-neutral-800/80 bg-transparent text-neutral-400 hover:bg-neutral-900/80 hover:text-white disabled:opacity-50 transition-colors text-sm font-medium px-4"
                    >
                      {t('Doorgaan zonder account', 'Continue without account')}
                    </button>

                    <button
                      type="button"
                      disabled={unblockSubmitting}
                      onClick={() => {
                        onClearBlockedAccount();
                      }}
                      className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 text-xs text-neutral-500 hover:text-white transition-colors"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>{t('Terug naar inloggen', 'Back to sign in')}</span>
                    </button>
                  </div>
                )}
              </motion.form>
            ) : pendingGoogleSetup ? (
              <motion.form
                key="google-username-step"
                onSubmit={handleGoogleUsernameSubmit}
                initial={{opacity: 0, x: 18, scale: 0.985}}
                animate={{opacity: 1, x: 0, scale: 1}}
                exit={{opacity: 0, x: -16, scale: 0.99}}
                transition={TRANSITION_STEP_SWITCH}
                className="w-full min-h-dvh sm:min-h-0 sm:max-w-md rounded-none sm:rounded-3xl border-0 sm:border border-neutral-800 bg-black sm:bg-neutral-950 px-6 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] sm:p-9 shadow-none sm:shadow-2xl flex flex-col items-center justify-center text-center"
              >
                <div className="w-[144px] h-[44px] sm:w-[160px] sm:h-[48px] overflow-hidden mb-3 flex items-center justify-center select-none pointer-events-none">
                  <img
                    src="/assets/aistudio/logo-optimized.jpg"
                    alt="Opentalk"
                    draggable={false}
                    loading="eager"
                    decoding="sync"
                    className="w-full h-full object-contain object-center contrast-110 mix-blend-screen select-none"
                  />
                </div>
                {pendingGoogleSetup.avatarUrl && (
                  <div className="mb-3">
                    <UserAvatar
                      name={googleUsername || pendingGoogleSetup.email || 'G'}
                      avatarUrl={pendingGoogleSetup.avatarUrl}
                      size="lg"
                    />
                  </div>
                )}

                <h2
                  id="name-prompt-title"
                  className="text-2xl sm:text-3xl font-bold tracking-tight text-white mb-2"
                >
                  {t('Kies je naam.', 'Choose your name.')}
                </h2>
                <p className="text-sm text-neutral-400 mb-6">
                  {pendingGoogleSetup.email
                    ? t(
                        `Verbonden met ${pendingGoogleSetup.email}. Kies hoe anderen je zien.`,
                        `Connected to ${pendingGoogleSetup.email}. Choose how others see you.`,
                      )
                    : t(
                        'Kies een gebruikersnaam om je account te voltooien.',
                        'Choose a username to complete your account.',
                      )}
                </p>

                <input
                  ref={googleNameRef}
                  type="text"
                  value={googleUsername}
                  onChange={(e) => {
                    setGoogleUsername(e.target.value);
                    if (localError) {
                      setLocalError(null);
                    }
                    if (errorMessage) {
                      onClearError();
                    }
                  }}
                  maxLength={28}
                  autoFocus
                  autoComplete="username"
                  aria-label={t('Gebruikersnaam', 'Username')}
                  placeholder={t('Jouw gebruikersnaam', 'Your username')}
                  className="w-full bg-black border border-neutral-800 focus:border-white rounded-2xl px-4 py-3.5 text-base text-white placeholder-neutral-600 outline-none transition-colors duration-150"
                />

                <div className="min-h-[24px] mt-2.5 flex items-center justify-center">
                  <AnimatePresence mode="wait">
                    {activeError && (
                      <motion.p
                        key={activeError}
                        initial={{opacity: 0, y: -4}}
                        animate={{opacity: 1, y: 0}}
                        exit={{opacity: 0, y: -4}}
                        transition={{duration: 0.15}}
                        className="text-xs text-neutral-300"
                      >
                        {activeError}
                      </motion.p>
                    )}
                  </AnimatePresence>
                </div>

                <button
                  type="submit"
                  disabled={!canSubmitGoogleName}
                  className="mt-2 w-full min-h-[52px] rounded-2xl bg-white text-black text-base font-semibold hover:bg-neutral-200 disabled:bg-neutral-900 disabled:text-neutral-600 transition-colors duration-150"
                >
                  {isSubmitting ? t('Account voltooien...', 'Completing account...') : t('Doorgaan', 'Continue')}
                </button>

                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={onCancelGoogleSignup}
                  className="mt-3 min-h-[40px] inline-flex items-center gap-1.5 text-xs text-neutral-500 hover:text-white transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{t('Terug naar inloggen', 'Back to sign in')}</span>
                </button>
              </motion.form>
            ) : pendingEmailChallenge ? (
              <motion.form
                key="email-verification-step"
                onSubmit={handleVerifyCodeSubmit}
                initial={{opacity: 0, x: 18, scale: 0.985}}
                animate={{opacity: 1, x: 0, scale: 1}}
                exit={{opacity: 0, x: -16, scale: 0.99}}
                transition={TRANSITION_STEP_SWITCH}
                className="w-full min-h-dvh sm:min-h-0 sm:max-w-md rounded-none sm:rounded-3xl border-0 sm:border border-neutral-800 bg-black sm:bg-neutral-950 px-6 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] sm:p-9 shadow-none sm:shadow-2xl flex flex-col items-center justify-center text-center"
              >
                <div className="w-[144px] h-[44px] sm:w-[160px] sm:h-[48px] overflow-hidden mb-4 flex items-center justify-center select-none pointer-events-none">
                  <img
                    src="/assets/aistudio/logo-optimized.jpg"
                    alt="Opentalk"
                    draggable={false}
                    loading="eager"
                    decoding="sync"
                    className="w-full h-full object-contain object-center contrast-110 mix-blend-screen select-none"
                  />
                </div>

                <div className="w-12 h-12 rounded-2xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-white mb-4">
                  <Mail className="w-5 h-5" />
                </div>

                <h2
                  id="name-prompt-title"
                  className="text-2xl sm:text-3xl font-bold tracking-tight text-white mb-2"
                >
                  {t('Controleer je e-mail.', 'Check your email.')}
                </h2>
                <p className="text-sm text-neutral-400 mb-6 leading-relaxed">
                  {t('We hebben een 6-cijferige code gestuurd naar ', 'We sent a 6-digit code to ')}
                  <span className="text-white font-medium">{pendingEmailChallenge.maskedEmail}</span>.
                </p>

                <input
                  ref={codeInputRef}
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  autoFocus
                  value={verificationCode}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setVerificationCode(digits);
                    if (localError) {
                      setLocalError(null);
                    }
                    if (errorMessage) {
                      onClearError();
                    }
                  }}
                  aria-label={t('6-cijferige verificatiecode', '6-digit verification code')}
                  placeholder="000000"
                  className="w-full bg-black border border-neutral-800 focus:border-white rounded-2xl px-4 py-3.5 text-center text-xl font-semibold tracking-[0.4em] text-white placeholder-neutral-700 outline-none transition-colors duration-150 tabular-nums"
                />

                <div className="min-h-[24px] mt-2.5 flex items-center justify-center">
                  <AnimatePresence mode="wait">
                    {activeError && (
                      <motion.p
                        key={activeError}
                        initial={{opacity: 0, y: -4}}
                        animate={{opacity: 1, y: 0}}
                        exit={{opacity: 0, y: -4}}
                        transition={{duration: 0.15}}
                        className="text-xs text-neutral-300"
                      >
                        {activeError}
                      </motion.p>
                    )}
                  </AnimatePresence>
                </div>

                <button
                  type="submit"
                  disabled={!canSubmitCode}
                  className="mt-2 w-full min-h-[52px] rounded-2xl bg-white text-black text-base font-semibold hover:bg-neutral-200 disabled:bg-neutral-900 disabled:text-neutral-600 transition-colors duration-150"
                >
                  {isSubmitting
                    ? t('Controleren...', 'Verifying...')
                    : t('Verifiëren en doorgaan', 'Verify and continue')}
                </button>

                <div className="mt-4 w-full flex flex-col items-center gap-2">
                  <button
                    type="button"
                    disabled={isSubmitting || resendSecondsLeft > 0}
                    onClick={() => {
                      setLocalError(null);
                      onClearError();
                      void onResendAuthCode();
                    }}
                    className="w-full min-h-[44px] rounded-2xl border border-neutral-800 bg-black text-neutral-300 hover:bg-neutral-900 hover:text-white disabled:text-neutral-600 disabled:hover:bg-black transition-colors text-xs font-medium tabular-nums"
                  >
                    {resendSecondsLeft > 0
                      ? t(
                          `Code opnieuw versturen (${resendSecondsLeft}s)`,
                          `Resend code (${resendSecondsLeft}s)`,
                        )
                      : t('Verificatiecode opnieuw versturen', 'Resend verification code')}
                  </button>

                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => {
                      setLocalError(null);
                      onCancelEmailChallenge();
                    }}
                    className="min-h-[40px] inline-flex items-center gap-1.5 text-xs text-neutral-500 hover:text-white transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{t('Gegevens aanpassen', 'Edit details')}</span>
                  </button>
                </div>
              </motion.form>
            ) : (
              <motion.form
                key="google-only-auth-step"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleGoogleClick();
                }}
                initial={{opacity: 0, scale: 0.965, y: 12}}
                animate={{opacity: 1, scale: 1, y: 0}}
                exit={{opacity: 0, x: -16, scale: 0.985}}
                transition={TRANSITION_MODAL_DIALOG}
                className="w-full min-h-dvh sm:min-h-0 sm:max-w-md rounded-none sm:rounded-3xl border-0 sm:border border-neutral-800 bg-black sm:bg-neutral-950 px-6 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] sm:p-9 shadow-none sm:shadow-2xl flex flex-col items-center justify-center text-center"
              >
                <div className="w-[144px] h-[44px] sm:w-[160px] sm:h-[48px] overflow-hidden mb-3 flex items-center justify-center select-none pointer-events-none">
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
                  id="name-prompt-title"
                  className="text-2xl sm:text-3xl font-bold tracking-tight text-white mb-2"
                >
                  {t('Welkom bij Opentalk.', 'Welcome to Opentalk.')}
                </h2>
                <p className="text-sm text-neutral-400 mb-8">
                  {t(
                    'Meld je aan met je Google-account om te beginnen.',
                    'Sign in with your Google account to get started.',
                  )}
                </p>

                <div className="min-h-[24px] mb-3 flex items-center justify-center">
                  <AnimatePresence mode="wait">
                    {activeError && (
                      <motion.p
                        key={activeError}
                        initial={{opacity: 0, y: -4}}
                        animate={{opacity: 1, y: 0}}
                        exit={{opacity: 0, y: -4}}
                        transition={{duration: 0.15}}
                        className="text-xs text-neutral-300"
                      >
                        {activeError}
                      </motion.p>
                    )}
                  </AnimatePresence>
                </div>

                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void handleGoogleClick()}
                  className="w-full min-h-[52px] rounded-2xl bg-white text-black hover:bg-neutral-200 disabled:opacity-50 transition-colors duration-150 text-sm font-semibold flex items-center justify-center gap-2.5 px-4 shadow-lg"
                >
                  <GoogleGlyph />
                  <span>
                    {isSubmitting
                      ? t('Verbinden met Google...', 'Connecting to Google...')
                      : t('Inloggen met Google', 'Sign in with Google')}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={async () => {
                    setLocalError(null);
                    onClearError();
                    await onContinueAsGuest();
                  }}
                  className="mt-3 w-full min-h-[46px] rounded-2xl border border-neutral-800/80 bg-transparent text-neutral-400 hover:bg-neutral-900/80 hover:text-white disabled:opacity-50 transition-colors duration-150 text-sm font-medium px-4"
                >
                  {t('Doorgaan zonder account', 'Continue without account')}
                </button>

                <div className="mt-5 inline-flex items-center gap-1 rounded-full border border-neutral-800 bg-black p-1">
                  <button
                    type="button"
                    onClick={() => setLanguage('en')}
                    className={`px-3 py-1 rounded-full text-[11px] font-medium transition-colors ${
                      lang === 'en' ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
                    }`}
                  >
                    English
                  </button>
                  <button
                    type="button"
                    onClick={() => setLanguage('nl')}
                    className={`px-3 py-1 rounded-full text-[11px] font-medium transition-colors ${
                      lang === 'nl' ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
                    }`}
                  >
                    Nederlands
                  </button>
                </div>

                <p className="mt-4 text-[11px] leading-relaxed text-neutral-500">
                  {t('Als je doorgaat, ga je akkoord met het ', 'By continuing, you agree to the ')}
                  <a
                    href="/privacy"
                    onClick={(e) => {
                      if (onOpenLegal) {
                        e.preventDefault();
                        onOpenLegal('privacy');
                      }
                    }}
                    className="text-neutral-300 hover:text-white underline underline-offset-2 transition-colors"
                  >
                    {t('privacybeleid', 'Privacy Policy')}
                  </a>
                  {t(' en de ', ' and ')}
                  <a
                    href="/algemene-voorwaarden"
                    onClick={(e) => {
                      if (onOpenLegal) {
                        e.preventDefault();
                        onOpenLegal('terms');
                      }
                    }}
                    className="text-neutral-300 hover:text-white underline underline-offset-2 transition-colors"
                  >
                    {t('algemene voorwaarden', 'Terms of Service')}
                  </a>
                  .
                </p>
              </motion.form>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
