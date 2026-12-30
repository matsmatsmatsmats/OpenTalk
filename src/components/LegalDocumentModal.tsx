import {
  ArrowLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  X,
} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {type FormEvent, useEffect, useRef, useState} from 'react';
import type {TesterAccountChoice, TesterAccountChoiceId} from '../hooks/useTalkChat.ts';
import {useLanguage} from '../i18n/index.tsx';
import {TRANSITION_BACKDROP, TRANSITION_MODAL_DIALOG} from '../utils/motionPresets.ts';
import {VerifiedBadge} from './VerifiedBadge.tsx';

export type LegalDocType = 'privacy' | 'terms';

const TESTER_SWITCH_THRESHOLD = 10;

interface LegalDocumentViewProps {
  open: boolean;
  docType: LegalDocType;
  standalone?: boolean;
  onChangeDocType: (type: LegalDocType) => void;
  onClose: () => void;
  onVerifyTesterCode?: (code: string) => Promise<{
    ok: boolean;
    error?: string;
    grantToken?: string;
    accounts?: TesterAccountChoice[];
  }>;
  onSelectTesterAccount?: (
    grantToken: string,
    account: TesterAccountChoiceId,
  ) => Promise<{ok: boolean; error?: string; expired?: boolean}>;
}

export function LegalDocumentModal({
  open,
  docType,
  standalone = false,
  onChangeDocType,
  onClose,
  onVerifyTesterCode,
  onSelectTesterAccount,
}: LegalDocumentViewProps) {
  const {t, lang} = useLanguage();
  const scrollRef = useRef<HTMLDivElement>(null);
  const switchCountRef = useRef<number>(0);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const [codePromptOpen, setCodePromptOpen] = useState(false);
  const [codeValue, setCodeValue] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [isSubmittingCode, setIsSubmittingCode] = useState(false);
  const [grantToken, setGrantToken] = useState<string | null>(null);
  const [accountChoices, setAccountChoices] = useState<TesterAccountChoice[]>([]);
  const [selectingAccountId, setSelectingAccountId] = useState<TesterAccountChoiceId | null>(null);
  const lastUpdatedLabel = lang === 'en' ? 'December 29, 2026' : '29 december 2026';
  const isDialogBusy = isSubmittingCode || selectingAccountId !== null;

  const resetCodeDialogState = () => {
    setCodePromptOpen(false);
    setCodeValue('');
    setShowCode(false);
    setCodeError(null);
    setIsSubmittingCode(false);
    setGrantToken(null);
    setAccountChoices([]);
    setSelectingAccountId(null);
  };

  useEffect(() => {
    if (!open) {
      switchCountRef.current = 0;
      resetCodeDialogState();
      return;
    }
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [open, docType]);

  useEffect(() => {
    if (codePromptOpen && !grantToken) {
      const timer = window.setTimeout(() => {
        codeInputRef.current?.focus();
      }, 40);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [codePromptOpen, grantToken]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (codePromptOpen) {
          if (!isDialogBusy) {
            resetCodeDialogState();
          }
          return;
        }
        if (!standalone) {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, standalone, codePromptOpen, isDialogBusy, onClose]);

  const handleSwitchDocType = (nextType: LegalDocType) => {
    if (nextType !== docType) {
      const nextCount = switchCountRef.current + 1;
      if (onVerifyTesterCode && onSelectTesterAccount && nextCount >= TESTER_SWITCH_THRESHOLD) {
        switchCountRef.current = 0;
        setCodeValue('');
        setCodeError(null);
        setShowCode(false);
        setGrantToken(null);
        setAccountChoices([]);
        setSelectingAccountId(null);
        setCodePromptOpen(true);
      } else {
        switchCountRef.current = nextCount;
      }
    }
    onChangeDocType(nextType);
  };

  const handleCloseCodePrompt = () => {
    if (isDialogBusy) {
      return;
    }
    resetCodeDialogState();
  };

  const handleSubmitCode = async (e: FormEvent) => {
    e.preventDefault();
    if (!onVerifyTesterCode || isDialogBusy) {
      return;
    }
    const trimmed = codeValue.trim();
    if (!trimmed) {
      setCodeError(t('Vul een code in.', 'Please enter a code.'));
      return;
    }
    setIsSubmittingCode(true);
    setCodeError(null);
    try {
      const result = await onVerifyTesterCode(trimmed);
      if (result.ok && result.grantToken && Array.isArray(result.accounts)) {
        setGrantToken(result.grantToken);
        setAccountChoices(result.accounts);
        setCodeValue('');
        setShowCode(false);
        setCodeError(null);
        switchCountRef.current = 0;
      } else {
        setCodeError(
          result.error || t('Onjuiste code. Probeer het opnieuw.', 'Incorrect code. Please try again.'),
        );
      }
    } catch {
      setCodeError(t('Er ging iets mis. Probeer het opnieuw.', 'Something went wrong. Please try again.'));
    } finally {
      setIsSubmittingCode(false);
    }
  };

  const handleChooseAccount = async (accountId: TesterAccountChoiceId) => {
    if (!onSelectTesterAccount || !grantToken || isDialogBusy) {
      return;
    }
    setSelectingAccountId(accountId);
    setCodeError(null);
    try {
      const result = await onSelectTesterAccount(grantToken, accountId);
      if (result.ok) {
        resetCodeDialogState();
        switchCountRef.current = 0;
      } else {
        if (result.expired) {
          setGrantToken(null);
          setAccountChoices([]);
        }
        setCodeError(
          result.error ||
            t('Aanmelden mislukt. Probeer het opnieuw.', 'Sign-in failed. Please try again.'),
        );
      }
    } catch {
      setCodeError(
        t('Er ging iets mis. Probeer het opnieuw.', 'Something went wrong. Please try again.'),
      );
    } finally {
      setSelectingAccountId(null);
    }
  };

  const content = (
    <div
      className={
        standalone
          ? 'min-h-dvh w-full bg-black text-white flex flex-col'
          : 'w-full max-w-3xl max-h-[88vh] rounded-3xl bg-neutral-950 border border-neutral-800 shadow-2xl flex flex-col overflow-hidden'
      }
    >
      <div className="flex-none border-b border-neutral-800/90 px-5 sm:px-7 py-4 bg-black/95 backdrop-blur-sm">
        <div className="max-w-3xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-full bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 flex items-center justify-center text-neutral-300 hover:text-white transition-colors shrink-0"
              aria-label={t('Terug', 'Back')}
            >
              {standalone ? <ArrowLeft className="w-4 h-4" /> : <X className="w-4 h-4" />}
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {docType === 'privacy' ? (
                  <Lock className="w-4 h-4 text-neutral-300 shrink-0" />
                ) : (
                  <FileText className="w-4 h-4 text-neutral-300 shrink-0" />
                )}
                <h1 className="text-base sm:text-lg font-semibold text-white truncate">
                  {docType === 'privacy'
                    ? t('Privacybeleid', 'Privacy Policy')
                    : t('Algemene Voorwaarden', 'Terms of Service')}
                </h1>
              </div>
              <p className="text-[11px] text-neutral-500">
                Opentalk · {t(`Laatst bijgewerkt op ${lastUpdatedLabel}`, `Last updated ${lastUpdatedLabel}`)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 rounded-full bg-neutral-900 border border-neutral-800 p-1">
            <button
              type="button"
              onClick={() => handleSwitchDocType('privacy')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors ${
                docType === 'privacy'
                  ? 'bg-white text-black'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              {t('Privacybeleid', 'Privacy Policy')}
            </button>
            <button
              type="button"
              onClick={() => handleSwitchDocType('terms')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors ${
                docType === 'terms'
                  ? 'bg-white text-black'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              {t('Algemene voorwaarden', 'Terms of Service')}
            </button>
          </div>
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 sm:px-7 py-6 sm:py-8">
        <div className="max-w-3xl mx-auto space-y-6 text-sm leading-relaxed text-neutral-300">
          {docType === 'privacy' ? (
            lang === 'en' ? <PrivacyPolicyContentEn /> : <PrivacyPolicyContentNl />
          ) : lang === 'en' ? (
            <TermsOfServiceContentEn />
          ) : (
            <TermsOfServiceContentNl />
          )}
        </div>
      </div>

      <div className="flex-none border-t border-neutral-800/90 px-5 sm:px-7 py-3.5 bg-black/95">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-neutral-500">
            <ShieldCheck className="w-4 h-4 text-neutral-400 shrink-0" />
            <span>
              {t(
                'Beveiligde accounts & AVG-conforme gegevensverwerking',
                'Secured accounts & GDPR-compliant data processing',
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-semibold transition-colors"
          >
            {t('Sluiten', 'Close')}
          </button>
        </div>
      </div>
    </div>
  );

  const getAccountSubtitle = (id: TesterAccountChoiceId): string => {
    if (id === 'admin') {
      return t('Beheerdersaccount', 'Administrator account');
    }
    if (id === 'mats') {
      return t('Eigenaarsaccount', 'Owner account');
    }
    return t('Nieuw normaal testaccount', 'New standard tester account');
  };

  const codeDialog = (
    <AnimatePresence>
      {codePromptOpen && (
        <motion.div
          key="tester-code-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="tester-code-title"
          initial={{opacity: 0}}
          animate={{opacity: 1}}
          exit={{opacity: 0}}
          transition={TRANSITION_BACKDROP}
          className="fixed inset-0 z-[80] bg-black/85 backdrop-blur-md flex items-center justify-center p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              handleCloseCodePrompt();
            }
          }}
        >
          <motion.div
            initial={{opacity: 0, scale: 0.96, y: 10}}
            animate={{opacity: 1, scale: 1, y: 0}}
            exit={{opacity: 0, scale: 0.97, y: 8}}
            transition={TRANSITION_MODAL_DIALOG}
            className="w-full max-w-sm rounded-3xl bg-neutral-950 border border-neutral-800 shadow-2xl p-6 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 mb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-neutral-900 border border-neutral-800 flex items-center justify-center text-white shrink-0">
                  <KeyRound className="w-4 h-4" />
                </div>
                <div>
                  <h2 id="tester-code-title" className="text-base font-semibold text-white">
                    {grantToken
                      ? t('Kies een account', 'Choose an account')
                      : t('Toegangscode', 'Access code')}
                  </h2>
                  <p className="text-xs text-neutral-400">
                    {grantToken
                      ? t(
                          'Selecteer met welk account je wilt doorgaan.',
                          'Select which account you want to continue with.',
                        )
                      : t('Voer de code in om door te gaan.', 'Enter the code to continue.')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseCodePrompt}
                disabled={isDialogBusy}
                className="w-8 h-8 rounded-full bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 flex items-center justify-center text-neutral-400 hover:text-white transition-colors shrink-0 disabled:opacity-50"
                aria-label={t('Sluiten', 'Close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!grantToken ? (
              <form onSubmit={handleSubmitCode} className="space-y-4">
                <div className="relative">
                  <input
                    ref={codeInputRef}
                    type={showCode ? 'text' : 'password'}
                    value={codeValue}
                    onChange={(e) => {
                      setCodeValue(e.target.value);
                      if (codeError) {
                        setCodeError(null);
                      }
                    }}
                    placeholder={t('Code invoeren...', 'Enter code...')}
                    autoComplete="off"
                    spellCheck={false}
                    disabled={isDialogBusy}
                    className="w-full h-11 rounded-2xl bg-black border border-neutral-800 focus:border-white/60 focus:outline-none px-4 pr-11 text-sm text-white placeholder:text-neutral-600 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCode((prev) => !prev)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-neutral-500 hover:text-white transition-colors"
                    aria-label={showCode ? t('Code verbergen', 'Hide code') : t('Code tonen', 'Show code')}
                  >
                    {showCode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {codeError && (
                  <p className="text-xs text-red-400 px-1" role="alert">
                    {codeError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleCloseCodePrompt}
                    disabled={isDialogBusy}
                    className="px-4 py-2 rounded-full bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-xs font-medium text-neutral-300 hover:text-white transition-colors disabled:opacity-50"
                  >
                    {t('Annuleren', 'Cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={isDialogBusy || !codeValue.trim()}
                    className="px-5 py-2 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-semibold transition-colors disabled:opacity-40"
                  >
                    {isSubmittingCode
                      ? t('Controleren...', 'Checking...')
                      : t('Bevestigen', 'Confirm')}
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-3">
                <div className="space-y-2">
                  {accountChoices.map((choice) => {
                    const isSelecting = selectingAccountId === choice.id;
                    const initial = choice.name.trim().charAt(0).toUpperCase() || '?';
                    return (
                      <button
                        key={choice.id}
                        type="button"
                        onClick={() => void handleChooseAccount(choice.id)}
                        disabled={isDialogBusy}
                        className="w-full flex items-center justify-between gap-3 rounded-2xl bg-black hover:bg-neutral-900 border border-neutral-800 hover:border-neutral-600 px-3.5 py-3 text-left transition-colors disabled:opacity-50"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {choice.avatarUrl ? (
                            <img
                              src={choice.avatarUrl}
                              alt={choice.name}
                              className="w-10 h-10 rounded-full object-cover border border-neutral-800 shrink-0"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-full bg-neutral-900 border border-neutral-800 flex items-center justify-center text-sm font-semibold text-white shrink-0">
                              {initial}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-sm font-semibold text-white truncate">
                                {choice.name}
                              </span>
                              {choice.badgeColor && (
                                <VerifiedBadge color={choice.badgeColor} size="xs" />
                              )}
                            </div>
                            <p className="text-xs text-neutral-400 truncate">
                              {getAccountSubtitle(choice.id)}
                            </p>
                          </div>
                        </div>
                        <div className="shrink-0 text-neutral-500">
                          {isSelecting ? (
                            <Loader2 className="w-4 h-4 animate-spin text-white" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {codeError && (
                  <p className="text-xs text-red-400 px-1" role="alert">
                    {codeError}
                  </p>
                )}

                <div className="flex items-center justify-end pt-1">
                  <button
                    type="button"
                    onClick={handleCloseCodePrompt}
                    disabled={isDialogBusy}
                    className="px-4 py-2 rounded-full bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-xs font-medium text-neutral-300 hover:text-white transition-colors disabled:opacity-50"
                  >
                    {t('Annuleren', 'Cancel')}
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  if (standalone) {
    return open ? (
      <>
        {content}
        {codeDialog}
      </>
    ) : null;
  }

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{opacity: 0}}
            animate={{opacity: 1}}
            exit={{opacity: 0}}
            transition={TRANSITION_BACKDROP}
            className="fixed inset-0 z-[70] bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-5"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                onClose();
              }
            }}
          >
            <motion.div
              initial={{opacity: 0, scale: 0.97, y: 10}}
              animate={{opacity: 1, scale: 1, y: 0}}
              exit={{opacity: 0, scale: 0.98, y: 8}}
              transition={TRANSITION_MODAL_DIALOG}
              className="w-full max-w-3xl flex justify-center"
              onClick={(e) => e.stopPropagation()}
            >
              {content}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {codeDialog}
    </>
  );
}

function LegalSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2.5 border-b border-neutral-900 pb-5 last:border-b-0 last:pb-0">
      <h2 className="text-base font-semibold text-white">{title}</h2>
      <div className="space-y-2 text-neutral-300">{children}</div>
    </section>
  );
}

function PrivacyPolicyContentNl() {
  return (
    <>
      <div className="rounded-2xl border border-neutral-800 bg-neutral-900/50 p-4 text-xs sm:text-sm text-neutral-300">
        Dit privacybeleid legt duidelijk en transparant uit welke persoonsgegevens{' '}
        <strong className="text-white">Opentalk</strong> verzamelt, waarom wij dat doen, hoe jouw
        account en gegevens worden beveiligd, en welke rechten jij hebt op grond van de Algemene
        Verordening Gegevensbescherming (AVG / GDPR).
      </div>

      <LegalSection title="1. Wie wij zijn en toepassingsgebied">
        <p>
          Opentalk is een real-time communicatieplatform voor tekstchats, groepsgesprekken,
          mediabestanden, stickers en spraak-/videogesprekken. Dit beleid is van toepassing op alle
          bezoekers, geregistreerde gebruikers en gastgebruikers van de Opentalk-webapplicatie.
        </p>
      </LegalSection>

      <LegalSection title="2. Welke gegevens wij verwerken">
        <p>Afhankelijk van hoe je Opentalk gebruikt, verwerken wij de volgende categorieën gegevens:</p>
        <ul className="list-disc pl-5 space-y-1.5 text-neutral-300">
          <li>
            <strong className="text-white">Accountgegevens:</strong> gekozen gebruikersnaam,
            e-mailadres, tijdstip van e-mailverificatie en (indien ingesteld) een gehasht
            wachtwoord. Bij inloggen of koppelen met Google verwerken wij ook je Google-account-ID
            (UID), geverifieerde Google-e-mailadres en optioneel je Google-profielfoto.
          </li>
          <li>
            <strong className="text-white">Profielgegevens:</strong> je gebruikersnaam, gekozen
            profielfoto, optionele bio (maximaal 160 tekens), verificatiestatus en persoonlijke
            blokkeerlijst.
          </li>
          <li>
            <strong className="text-white">Chat- en mediagegevens:</strong> verzonden en
            bewerkte chatberichten, tijdstempels, leesbevestigingen, geüploade bijlagen
            (afbeeldingen, video’s, audioberichten en documenten) en zelfgemaakte stickers.
          </li>
          <li>
            <strong className="text-white">Spraak- en videobelgegevens:</strong> tijdelijke
            verbindingsgegevens en signalering (WebRTC) die nodig zijn om live audio, video of
            schermdeling tussen deelnemers in een gesprek tot stand te brengen. Audio- en
            videostreams worden niet op onze servers opgenomen of opgeslagen.
          </li>
          <li>
            <strong className="text-white">Gastgebruik en misbruikpreventie:</strong> als je
            kiest voor “Doorgaan zonder account” slaan wij geen blijvend profiel of blijvende
            chatgeschiedenis op. Om misbruik en spam te beperken houden wij tijdelijk een
            IP-gebaseerde dagteller bij voor de gastlimieten (maximaal 3 berichten, 1 minuut bellen
            en 4 AI-afbeeldingen per dag).
          </li>
          <li>
            <strong className="text-white">Meldingen en moderatie:</strong> meldingen die
            gebruikers indienen tegen een ander account (inclusief opgegeven reden en tijdstip),
            eventuele tijdelijke schorsingen en aanvragen tot accountopenzetting.
          </li>
          <li>
            <strong className="text-white">AI-functies (alleen op jouw verzoek):</strong> wanneer
            je actief op AI-afbeeldingen klikt, wordt uitsluitend jouw ingevoerde prompt verwerkt
            om het resultaat te genereren.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="3. Doeleinden en wettelijke grondslagen">
        <p>Wij verwerken gegevens uitsluitend op basis van geldige grondslagen uit de AVG:</p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong className="text-white">Uitvoering van de dienst (art. 6 lid 1 sub b AVG):</strong>{' '}
            om jouw account aan te maken, in te loggen, berichten af te leveren, media te tonen,
            chats te bewaren via cloudback-ups en live gesprekken mogelijk te maken.
          </li>
          <li>
            <strong className="text-white">Gerechtvaardigd belang (art. 6 lid 1 sub f AVG):</strong>{' '}
            voor het beveiligen van accounts en infrastructuur, het tegengaan van misbruik, spam en
            ongewenst gedrag, en voor het afhandelen van meldingen.
          </li>
          <li>
            <strong className="text-white">Toestemming (art. 6 lid 1 sub a AVG):</strong> voor
            optionele browserfuncties zoals camera, microfoon, schermdeling en pushmeldingen. Deze
            toestemming kun je altijd intrekken via je browserinstellingen.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="4. Beveiliging van jouw account en verbinding">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong className="text-white">Beveiligd transport:</strong> verbindingen lopen via
            HTTPS en beveiligde WebSockets (WSS); WebRTC spraak- en videoverbindingen maken gebruik
            van DTLS-SRTP.
          </li>
          <li>
            <strong className="text-white">Wachtwoord- en sessiebeveiliging:</strong> wachtwoorden
            worden nooit leesbaar opgeslagen, maar gehasht met <code className="text-neutral-200">scrypt</code>{' '}
            en een unieke cryptografische salt per gebruiker. Sessietokens worden alleen als
            SHA-256-hash opgeslagen en verstuurd via <code className="text-neutral-200">HttpOnly</code>-cookies
            met herkomstcontrole. Bij wijziging van je wachtwoord worden andere actieve sessies
            direct ingetrokken.
          </li>
          <li>
            <strong className="text-white">Verificatie en aanvalsbescherming:</strong> registratie
            en e-mailinloggen maken gebruik van eenmalige 6-cijferige verificatiecodes met
            beperkte geldigheid en poginglimiet. Invoervelden, uploads en verbindingen worden
            gecontroleerd met validatie en rate limiting tegen misbruik.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="5. Opslag en cloudback-up">
        <p>
          Berichten worden bewaard op onze server zodat gesprekken direct beschikbaar zijn. Wanneer
          je bent ingelogd met een geverifieerd Google-account worden jouw chatoverzichten en
          berichten automatisch gesynchroniseerd naar jouw persoonlijke, afgeschermde cloudback-up
          in Google Firestore. Beveiligingsregels zorgen ervoor dat uitsluitend jouw eigen
          geverifieerde account toegang heeft tot jouw back-up. Na een update van de website worden
          jouw chats automatisch hersteld.
        </p>
      </LegalSection>

      <LegalSection title="6. Bewaartermijnen">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong className="text-white">Account en profiel:</strong> bewaard zolang je account
            actief is of totdat je verwijdering aanvraagt.
          </li>
          <li>
            <strong className="text-white">Berichten en chats:</strong> bewaard zolang de
            betreffende chat bestaat of totdat een bericht door jou of een moderator wordt
            verwijderd.
          </li>
          <li>
            <strong className="text-white">Gastessies en verificatiecodes:</strong> gastessies
            vervallen automatisch korte tijd na het sluiten van de verbinding; eenmalige
            e-mailverificatiecodes vervallen na 10 minuten.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="7. Delen met derden">
        <p>
          Wij verkopen jouw persoonsgegevens nooit aan adverteerders of datamakelaars en plaatsen
          geen trackingcookies van derden. Gegevens worden uitsluitend verwerkt door technische
          dienstverleners die nodig zijn voor de werking van de dienst:
        </p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>Google Firebase Authentication &amp; Cloud Firestore (voor Google-inloggen en chatback-ups).</li>
          <li>E-mailprovider (SMTP / Resend) voor het versturen van jouw verificatiecodes.</li>
          <li>AI-verwerkers (Google Gemini / Cloudflare) uitsluitend wanneer je zelf een AI-functie gebruikt.</li>
        </ul>
      </LegalSection>

      <LegalSection title="8. Cookies en lokale opslag">
        <p>
          Opentalk gebruikt alleen strikt noodzakelijke, functionele opslag: de sessiecookie{' '}
          <code className="text-neutral-200">talk_session</code> om ingelogd te blijven, en lokale
          browseropslag voor jouw taalvoorkeur, databesparing, zijbalkstatus en eigen stickers.
        </p>
      </LegalSection>

      <LegalSection title="9. Jouw rechten">
        <p>Op grond van de AVG heb je recht op:</p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>Inzage in de gegevens die wij over jou verwerken;</li>
          <li>Correctie van je gebruikersnaam, bio, profielfoto of wachtwoord via Instellingen;</li>
          <li>Verwijdering van je eigen berichten, chats of volledige account;</li>
          <li>Beperking van of bezwaar tegen bepaalde verwerkingen;</li>
          <li>Het indienen van een klacht bij de Autoriteit Persoonsgegevens als je meent dat wij niet zorgvuldig met jouw privacy omgaan.</li>
        </ul>
      </LegalSection>

      <LegalSection title="10. Minderjarigen en wijzigingen">
        <p>
          Ben je jonger dan 16 jaar? Vraag dan toestemming aan een ouder of wettelijk
          vertegenwoordiger voordat je een account aanmaakt. Wij kunnen dit privacybeleid
          aanpassen wanneer de app of wetgeving verandert. De datum bovenaan toont altijd de
          meest recente versie.
        </p>
      </LegalSection>
    </>
  );
}

function PrivacyPolicyContentEn() {
  return (
    <>
      <div className="rounded-2xl border border-neutral-800 bg-neutral-900/50 p-4 text-xs sm:text-sm text-neutral-300">
        This Privacy Policy clearly explains what personal data <strong className="text-white">Opentalk</strong>{' '}
        collects, why we collect it, how your account is protected, and what rights you have under
        the General Data Protection Regulation (GDPR).
      </div>

      <LegalSection title="1. Who we are and scope">
        <p>
          Opentalk is a real-time communication platform for text chats, group conversations, media
          sharing, stickers, and voice/video calling. This policy applies to all visitors,
          registered users, and guest users of the Opentalk web application.
        </p>
      </LegalSection>

      <LegalSection title="2. What data we process">
        <p>Depending on how you use Opentalk, we process the following categories of data:</p>
        <ul className="list-disc pl-5 space-y-1.5 text-neutral-300">
          <li>
            <strong className="text-white">Account details:</strong> chosen username, email address,
            email verification timestamp, and (if set) a hashed password. When signing in with or
            linking Google, we also process your Google account ID (UID), verified email address,
            and optional profile picture.
          </li>
          <li>
            <strong className="text-white">Profile information:</strong> your username, profile
            photo, optional bio (up to 160 characters), verification status, and personal block
            list.
          </li>
          <li>
            <strong className="text-white">Chat and media data:</strong> sent and edited messages,
            timestamps, read receipts, uploaded attachments (images, videos, voice notes, and
            documents), and custom stickers.
          </li>
          <li>
            <strong className="text-white">Voice and video call data:</strong> temporary WebRTC
            connection and signaling metadata required to establish live audio, video, or screen
            sharing between participants. Audio and video streams are not recorded or stored on our
            servers.
          </li>
          <li>
            <strong className="text-white">Guest usage and abuse prevention:</strong> if you choose
            “Continue without account”, we do not store a permanent profile or chat history. To limit
            spam and abuse, we temporarily track daily IP-based guest limits (up to 3 messages, 1
            minute of calling, and 4 AI images per day).
          </li>
          <li>
            <strong className="text-white">Reports and moderation:</strong> user reports filed
            against another account (including the stated reason and timestamp), temporary
            suspensions, and unblock requests.
          </li>
          <li>
            <strong className="text-white">AI features (only on request):</strong> when you actively
            generate an AI image, only your entered prompt is processed to produce the result.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="3. Purposes and legal bases">
        <p>We process personal data solely on valid legal grounds under the GDPR:</p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong className="text-white">Performance of the service (Art. 6(1)(b) GDPR):</strong>{' '}
            to create your account, sign you in, deliver messages, display media, keep cloud
            backups, and enable live calls.
          </li>
          <li>
            <strong className="text-white">Legitimate interest (Art. 6(1)(f) GDPR):</strong> to
            secure accounts and infrastructure, prevent spam and abuse, and handle moderation
            reports.
          </li>
          <li>
            <strong className="text-white">Consent (Art. 6(1)(a) GDPR):</strong> for optional
            browser permissions such as camera, microphone, screen sharing, and push notifications.
            You can revoke these at any time in your browser settings.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="4. Account and transport security">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong className="text-white">Secure transport:</strong> traffic runs over HTTPS and
            secure WebSockets (WSS); WebRTC audio and video streams use DTLS-SRTP.
          </li>
          <li>
            <strong className="text-white">Password and session protection:</strong> passwords are
            never stored in readable form and are hashed using <code className="text-neutral-200">scrypt</code>{' '}
            with a unique per-user salt. Session tokens are stored only as SHA-256 hashes and sent
            via <code className="text-neutral-200">HttpOnly</code> cookies with origin checks.
            Changing your password immediately revokes other active sessions.
          </li>
          <li>
            <strong className="text-white">Verification and rate limiting:</strong> sign-up and
            email verification use one-time 6-digit codes with expiration and attempt limits. Inputs
            and uploads are validated and protected with rate limiting.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="5. Storage and cloud backups">
        <p>
          Messages are stored on our server so conversations load quickly. When signed in with a
          verified Google account, your conversations and messages are automatically backed up to
          your private cloud backup in Google Firestore. Firestore security rules ensure that only
          your verified account can access your backup. After app updates, your chats are restored
          automatically.
        </p>
      </LegalSection>

      <LegalSection title="6. Retention periods">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong className="text-white">Account and profile:</strong> kept while your account is
            active or until you request deletion.
          </li>
          <li>
            <strong className="text-white">Messages and chats:</strong> kept while the conversation
            exists or until deleted by you or a moderator.
          </li>
          <li>
            <strong className="text-white">Guest sessions and verification codes:</strong> guest
            sessions expire automatically shortly after disconnect; one-time email verification
            codes expire after 10 minutes.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="7. Sharing with third parties">
        <p>
          We never sell your personal data to advertisers or data brokers and do not use third-party
          tracking cookies. Data is processed only by technical service providers needed to operate
          the service:
        </p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>Google Firebase Authentication &amp; Cloud Firestore (for Google sign-in and chat backups).</li>
          <li>Email provider (SMTP / Resend) to deliver verification codes.</li>
          <li>AI providers (Google Gemini / Cloudflare) only when you actively use an AI feature.</li>
        </ul>
      </LegalSection>

      <LegalSection title="8. Cookies and local storage">
        <p>
          Opentalk uses only strictly necessary functional storage: the{' '}
          <code className="text-neutral-200">talk_session</code> session cookie to keep you signed
          in, plus local browser storage for your language preference, Data Saver toggle, sidebar
          state, and saved stickers.
        </p>
      </LegalSection>

      <LegalSection title="9. Your rights">
        <p>Under the GDPR, you have the right to:</p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>Access the data we process about you;</li>
          <li>Update your username, bio, profile picture, or password in Settings;</li>
          <li>Delete your own messages, chats, or entire account;</li>
          <li>Restrict or object to certain processing activities;</li>
          <li>File a complaint with your local data protection authority if you believe your privacy rights have been violated.</li>
        </ul>
      </LegalSection>

      <LegalSection title="10. Minors and changes">
        <p>
          If you are under 16 years old, please ask a parent or legal guardian for permission before
          creating an account. We may update this Privacy Policy as the app or laws change. The date
          at the top always reflects the latest version.
        </p>
      </LegalSection>
    </>
  );
}

function TermsOfServiceContentNl() {
  return (
    <>
      <div className="rounded-2xl border border-neutral-800 bg-neutral-900/50 p-4 text-xs sm:text-sm text-neutral-300">
        Door in te loggen, een account aan te maken of Opentalk als gast te gebruiken, ga je
        akkoord met deze Algemene Voorwaarden en ons Privacybeleid. Lees ze zorgvuldig door.
      </div>

      <LegalSection title="1. Toepasselijkheid en definities">
        <p>
          Deze voorwaarden zijn van toepassing op ieder gebruik van het communicatieplatform{' '}
          <strong className="text-white">Opentalk</strong>, inclusief alle chatfuncties,
          mediadelingsmogelijkheden, stickers, AI-hulpmiddelen en spraak-/videogesprekken.
        </p>
      </LegalSection>

      <LegalSection title="2. Accounts, toegang en beveiliging">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong className="text-white">Eén gebruiker, juist gebruik:</strong> je mag geen
            account aanmaken onder een misleidende naam of jezelf voordoen als een ander persoon of
            beheerder.
          </li>
          <li>
            <strong className="text-white">Beveiliging van je inloggegevens:</strong> je bent zelf
            verantwoordelijk voor het geheimhouden van je wachtwoord, e-mailverificatiecodes en
            gekoppelde Google-toegang. Kies bij voorkeur een sterk, uniek wachtwoord van minimaal 8
            tekens.
          </li>
          <li>
            <strong className="text-white">Gastgebruik:</strong> zonder account kun je tijdelijk
            deelnemen binnen dagelijkse gebruikslimieten (maximaal 3 berichten, 1 minuut bellen en
            4 AI-afbeeldingen per dag). Gastgesprekken zijn tijdelijk en worden niet blijvend
            opgeslagen.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="3. Gedragsregels en verboden activiteiten">
        <p>
          Opentalk moet een veilige en respectvolle omgeving blijven voor iedereen. Het is ten
          strengste verboden om via Opentalk:
        </p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            Andere gebruikers lastig te vallen, te bedreigen, te intimideren, te discrimineren of
            privégegevens zonder toestemming te delen (doxing);
          </li>
          <li>
            Illegale inhoud, haatzaaiende uitingen, geweld, seksueel grensoverschrijdend materiaal
            of inhoud die minderjarigen schaadt te verspreiden;
          </li>
          <li>
            Schadelijke bestanden, virussen, malware, phishinglinks of kwaadaardige scripts te
            uploaden of te delen;
          </li>
          <li>
            Spam, massaberichten of geautomatiseerde bot-activiteit te versturen;
          </li>
          <li>
            Te proberen het platform, servers of andere accounts te hacken, brute-force-aanvallen
            uit te voeren, beveiligingscontroles te omzeilen of onbevoegd gegevens van anderen te
            benaderen.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="4. Jouw berichten, bestanden en rechten">
        <p>
          Jij behoudt het volledige eigendom van de berichten, foto’s, video’s, audioberichten,
          stickers en bestanden die jij via Opentalk plaatst. Door content te plaatsen verleen je
          Opentalk uitsluitend een technisch noodzakelijke, niet-exclusieve licentie om deze content
          op te slaan, te optimaliseren (zoals databesparing voor media) en af te leveren bij jou en
          de beoogde ontvangers.
        </p>
        <p>
          Je verklaart dat je gerechtigd bent om geüploade bestanden en afbeeldingen te delen en
          dat deze geen inbreuk maken op auteursrechten, merkenrechten of privacyrechten van
          derden.
        </p>
      </LegalSection>

      <LegalSection title="5. Blokkades, meldingen en moderatie">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong className="text-white">Persoonlijk blokkeren en melden:</strong> je kunt
            andere gebruikers melden en blokkeren. Bij wederzijdse of eenzijdige blokkade wordt het
            directe privégesprek bevroren en kunnen lopende gesprekken worden beëindigd.
          </li>
          <li>
            <strong className="text-white">Automatische bescherming:</strong> wanneer een account
            binnen 30 dagen door 3 of meer verschillende gebruikers wordt gemeld/geblokkeerd, kan
            het account automatisch tijdelijk voor 7 dagen worden geschorst ter bescherming van de
            gemeenschap.
          </li>
          <li>
            <strong className="text-white">Ingrijpen door beheerders:</strong> moderators en
            beheerders hebben het recht om berichten te verwijderen of accounts tijdelijk of
            permanent te blokkeren of verwijderen bij overtreding van deze voorwaarden.
          </li>
          <li>
            <strong className="text-white">Verzoek tot openzetting:</strong> als jouw account is
            vastgezet, kun je via het inlogscherm een gemotiveerd verzoek tot herbeoordeling
            indienen.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="6. Bellen en AI-functies">
        <p>
          Spraak- en videogesprekken dienen voor normale communicatie. Opentalk is geen
          telefoondienst en ondersteunt <strong className="text-white">geen noodoproepen</strong>{' '}
          (zoals 112). AI-afbeeldingen worden automatisch gegenereerd; wij garanderen niet dat
          gegenereerde afbeeldingen altijd foutloos of passend zijn, en jij blijft zelf
          verantwoordelijk voor wat je verstuurt.
        </p>
      </LegalSection>

      <LegalSection title="7. Beschikbaarheid, updates en aansprakelijkheid">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            Opentalk spant zich in om de dienst veilig, snel en bereikbaar te houden, maar biedt
            geen garantie op ononderbroken beschikbaarheid zonder onderhoud of storingen.
          </li>
          <li>
            Hoewel wij serveropslag en cloudback-ups gebruiken om chats te behouden bij updates, is
            Opentalk binnen de wettelijke grenzen niet aansprakelijk voor indirecte schade,
            gevolgschade, onbedoeld gegevensverlies of schade veroorzaakt door gedrag of geüploade
            bestanden van andere gebruikers.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="8. Beëindiging en wijzigingen">
        <p>
          Je kunt op ieder moment stoppen met het gebruik van Opentalk, je eigen chats verwijderen
          of uitloggen. Wij behouden ons het recht voor om functies toe te voegen, te wijzigen of
          deze Algemene Voorwaarden te actualiseren. Bij voortgezet gebruik na een wijziging stem
          je in met de bijgewerkte voorwaarden.
        </p>
      </LegalSection>

      <LegalSection title="9. Toepasselijk recht">
        <p>
          Op deze Algemene Voorwaarden, het Privacybeleid en het gebruik van Opentalk is
          Nederlands recht van toepassing, onverminderd dwingende consumentenbescherming in het
          land waar je woont.
        </p>
      </LegalSection>
    </>
  );
}

function TermsOfServiceContentEn() {
  return (
    <>
      <div className="rounded-2xl border border-neutral-800 bg-neutral-900/50 p-4 text-xs sm:text-sm text-neutral-300">
        By signing in, creating an account, or using Opentalk as a guest, you agree to these Terms
        of Service and our Privacy Policy. Please read them carefully.
      </div>

      <LegalSection title="1. Scope and definitions">
        <p>
          These terms apply to all use of the <strong className="text-white">Opentalk</strong>{' '}
          communication platform, including messaging, media sharing, stickers, AI tools, and
          voice/video calling.
        </p>
      </LegalSection>

      <LegalSection title="2. Accounts, access and security">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong className="text-white">One user, honest identity:</strong> do not create an
            account under a misleading name or impersonate another user or administrator.
          </li>
          <li>
            <strong className="text-white">Protecting your credentials:</strong> you are responsible
            for keeping your password, email verification codes, and linked Google access secure.
            Use a strong, unique password of at least 8 characters.
          </li>
          <li>
            <strong className="text-white">Guest access:</strong> without an account, you may
            participate within daily limits (up to 3 messages, 1 minute of calling, and 4 AI images
            per day). Guest conversations are temporary and not permanently saved.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="3. Conduct and prohibited activities">
        <p>
          Opentalk must remain a safe and respectful place for everyone. You may not use Opentalk
          to:
        </p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>Harass, threaten, intimidate, discriminate against, or dox other users;</li>
          <li>
            Share illegal content, hate speech, violence, sexually explicit abuse material, or
            anything harmful to minors;
          </li>
          <li>Upload or distribute viruses, malware, phishing links, or malicious scripts;</li>
          <li>Send spam, mass messages, or run automated bots;</li>
          <li>
            Attempt to hack, brute-force, bypass security checks, or gain unauthorized access to
            the platform, servers, or other accounts.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="4. Your content and rights">
        <p>
          You retain full ownership of the messages, photos, videos, voice notes, stickers, and
          files you post on Opentalk. By posting content, you grant Opentalk a limited,
          non-exclusive technical license solely to store, optimize (for example via Data Saver),
          and deliver that content to you and the intended recipients.
        </p>
        <p>
          You confirm that you have the right to share uploaded files and images and that they do
          not infringe third-party copyright, trademark, or privacy rights.
        </p>
      </LegalSection>

      <LegalSection title="5. Blocking, reports and moderation">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong className="text-white">Personal blocking and reporting:</strong> you can report
            and block other users. When a block is active, the direct message chat between both
            users is frozen and ongoing calls may be ended.
          </li>
          <li>
            <strong className="text-white">Automated protection:</strong> if an account is reported
            or blocked by 3 or more distinct users within 30 days, it may be automatically
            suspended for 7 days to protect the community.
          </li>
          <li>
            <strong className="text-white">Moderator action:</strong> moderators and administrators
            may delete messages or temporarily or permanently suspend or remove accounts that
            violate these terms.
          </li>
          <li>
            <strong className="text-white">Unblock requests:</strong> if your account is suspended,
            you may submit a review request from the sign-in screen.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="6. Calling and AI features">
        <p>
          Voice and video calls are intended for normal communication. Opentalk is not a telephone
          carrier and does <strong className="text-white">not support emergency calls</strong> (such
          as 911 or 112). AI images are generated automatically; we do not guarantee that generated
          content is always accurate or appropriate, and you remain responsible for what you share.
        </p>
      </LegalSection>

      <LegalSection title="7. Availability, updates and liability">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            Opentalk strives to keep the service fast, safe, and available, but does not guarantee
            uninterrupted uptime without maintenance or outages.
          </li>
          <li>
            While we use server storage and cloud backups to preserve chats across updates, to the
            extent permitted by law Opentalk is not liable for indirect or consequential damages,
            unintended data loss, or harm caused by other users’ conduct or uploaded files.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="8. Termination and changes">
        <p>
          You may stop using Opentalk, delete your chats, or sign out at any time. We reserve the
          right to add or modify features and update these Terms of Service. Continued use after
          updates means you accept the revised terms.
        </p>
      </LegalSection>

      <LegalSection title="9. Governing law">
        <p>
          These Terms of Service, the Privacy Policy, and your use of Opentalk are governed by
          Dutch law, without prejudice to mandatory consumer protection laws in your country of
          residence.
        </p>
      </LegalSection>
    </>
  );
}
