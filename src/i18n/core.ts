export type Language = 'nl' | 'en';

export const LANGUAGE_STORAGE_KEY = 'opentalk_language';

const META_DESCRIPTIONS: Record<Language, string> = {
  nl: "Minimalistische zwart-witte realtime chat- en belservice voor iedereen. Stuur direct berichten, foto's, video's en spraakberichten.",
  en: 'Minimalist black-and-white real-time chat and calling for everyone. Send messages, photos, videos, voice notes, and join calls instantly.',
};

export function readStoredLanguage(): Language | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (raw === 'nl' || raw === 'en') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

export function detectInitialLanguage(): Language {
  if (typeof window === 'undefined') {
    return 'en';
  }
  const stored = readStoredLanguage();
  if (stored) {
    return stored;
  }
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz === 'Europe/Amsterdam') {
      return 'nl';
    }
  } catch {
    // Ignore Intl errors
  }
  try {
    const navLang = (
      navigator.language ||
      (Array.isArray(navigator.languages) ? navigator.languages[0] : '') ||
      ''
    ).toLowerCase();
    if (navLang === 'nl-nl') {
      return 'nl';
    }
  } catch {
    // Ignore navigator errors
  }
  return 'en';
}

let activeLanguage: Language = detectInitialLanguage();

export function getLanguage(): Language {
  return activeLanguage;
}

export function setActiveLanguage(next: Language): void {
  activeLanguage = next;
}

export function getLocale(): string {
  return activeLanguage === 'nl' ? 'nl-NL' : 'en-US';
}

export function tr(nl: string, en: string): string {
  return activeLanguage === 'en' ? en : nl;
}

const EXACT_SERVER_TRANSLATIONS: Record<string, string> = {
  'Profiel niet gevonden.': 'Profile not found.',
  'Alleen ingelogde accounts kunnen back-ups herstellen.':
    'Only signed-in accounts can restore backups.',
  'Alleen ingelogde accounts kunnen deze actie uitvoeren.':
    'Only signed-in accounts can perform this action.',
  'Ongeldige gebruikersnaam.': 'Invalid username.',
  'Gebruikersnaam is al in gebruik.': 'Username is already taken.',
  'Ongeldige inloggegevens.': 'Invalid login credentials.',
  'Je bent tijdelijk geblokkeerd.': 'You are temporarily blocked.',
  'Je account is geblokkeerd.': 'Your account has been blocked.',
  'Je account is vastgezet.': 'Your account is suspended.',
  'Bericht niet gevonden.': 'Message not found.',
  'Chat niet gevonden.': 'Chat not found.',
  'Geen toegang.': 'Access denied.',
  'Geen toegang tot deze chat.': 'You do not have access to this chat.',
  'Geen toegang tot dit gesprek.': 'You do not have access to this conversation.',
  'Bestand is te groot.': 'File is too large.',
  'Ongeldig bestandstype.': 'Invalid file type.',
  'Upload mislukt.': 'Upload failed.',
  'Verzoek mislukt.': 'Request failed.',
  'Er ging iets mis.': 'Something went wrong.',
  'Probeer het opnieuw.': 'Please try again.',
  'Onbekende fout.': 'Unknown error.',
  'Sessie verlopen.': 'Session expired.',
  'Sessie verlopen. Log opnieuw in.': 'Session expired. Please sign in again.',
  'Wachtwoord gewijzigd. Log opnieuw in.': 'Password changed. Please sign in again.',
  'Te veel pogingen. Probeer het later opnieuw.': 'Too many attempts. Please try again later.',
  'Te veel verzoeken. Probeer het zo opnieuw.': 'Too many requests. Please try again shortly.',
  'Te veel registratieverzoeken. Probeer het over enkele minuten opnieuw.':
    'Too many sign-up requests. Please try again in a few minutes.',
  'Te veel verificatieverzoeken. Probeer het over enkele minuten opnieuw.':
    'Too many verification requests. Please try again in a few minutes.',
  'Te veel inlogpogingen. Probeer het over enkele minuten opnieuw.':
    'Too many sign-in attempts. Please try again in a few minutes.',
  'Te veel mislukte inlogpogingen. Probeer het over 15 minuten opnieuw.':
    'Too many failed sign-in attempts. Please try again in 15 minutes.',
  'Te veel wachtwoordwijzigingen. Probeer het over enkele minuten opnieuw.':
    'Too many password changes. Please try again in a few minutes.',
  'Te veel meldingen verzonden. Probeer het later opnieuw.':
    'Too many reports submitted. Please try again later.',
  'Te veel aanvragen vanaf dit netwerk. Probeer het later opnieuw.':
    'Too many requests from this network. Please try again later.',
  'Te veel uploads in korte tijd. Wacht even en probeer het opnieuw.':
    'Too many uploads in a short time. Please wait a moment and try again.',
  'Verificatiecode is ongeldig of verlopen.': 'Verification code is invalid or expired.',
  'Verificatiesessie is verlopen of ongeldig. Vraag een nieuwe code aan.':
    'Verification session expired or invalid. Please request a new code.',
  'Verificatiecode is verlopen. Vraag een nieuwe code aan.':
    'Verification code has expired. Please request a new code.',
  'Te vaak een onjuiste code ingevoerd. Vraag een nieuwe verificatiecode aan.':
    'Too many incorrect code attempts. Please request a new verification code.',
  'Onjuiste verificatiecode. Controleer je e-mail en probeer het opnieuw.':
    'Incorrect verification code. Check your email and try again.',
  'Verificatie-e-mail kon niet worden verzonden. Controleer je e-mailadres of probeer het opnieuw.':
    'Could not send verification email. Check your email address or try again.',
  'Ongeldig e-mailadres.': 'Invalid email address.',
  'Ongeldige herkomst van verzoek.': 'Invalid request origin.',
  'Vul een geldige naam in.': 'Please enter a valid name.',
  'Vul een code in.': 'Please enter a code.',
  'Onjuiste code. Probeer het opnieuw.': 'Incorrect code. Please try again.',
  'Toegangssessie verlopen. Voer de code opnieuw in.':
    'Access session expired. Please enter the code again.',
  'Vul een geldig e-mailadres in.': 'Please enter a valid email address.',
  'Vul de 6-cijferige verificatiecode uit je e-mail in.':
    'Enter the 6-digit verification code from your email.',
  'Vul je naam, e-mailadres en wachtwoord in.':
    'Please enter your name, email address, and password.',
  'Vul je gebruikersnaam in.': 'Please enter your username.',
  'Vul een geldige groepsnaam in.': 'Please enter a valid group name.',
  'Vul een reden in om te melden.': 'Please enter a reason for the report.',
  'Vul een uitleg in om account openzetting aan te vragen.':
    'Please provide an explanation to request account reactivation.',
  'Deze gebruikersnaam is geblokkeerd.': 'This username is blocked.',
  'Deze gebruikersnaam is gereserveerd.': 'This username is reserved.',
  'Deze gebruikersnaam is al in gebruik.': 'This username is already taken.',
  'Deze gebruikersnaam is al in gebruik. Kies een andere naam.':
    'This username is already taken. Please choose another name.',
  'Deze naam is al in gebruik. Log in of kies een andere naam.':
    'This name is already in use. Sign in or choose another name.',
  'Deze naam hoort al bij een account. Log in of kies een andere naam.':
    'This name belongs to an existing account. Sign in or choose another name.',
  'Deze gastnaam is nu al in gebruik. Kies een andere naam.':
    'This guest name is currently in use. Please choose another name.',
  'Kies een geldige naam om zonder account door te gaan.':
    'Choose a valid name to continue without an account.',
  'Dit e-mailadres is al gekoppeld aan een account.':
    'This email address is already linked to an account.',
  'Dit e-mailadres is al geregistreerd.': 'This email address is already registered.',
  'Dit e-mailadres komt niet overeen met dit account.':
    'This email address does not match this account.',
  'Dit e-mailadres hoort al bij een ander account.':
    'This email address already belongs to another account.',
  'Wachtwoord komt niet overeen met de aanvraag.':
    'Password does not match the original request.',
  'Onjuiste naam, e-mailadres of wachtwoord.': 'Incorrect name, email address, or password.',
  'Dit account gebruikt Google-inloggen. Log in met Google of stel een wachtwoord in via Instellingen.':
    'This account uses Google sign-in. Sign in with Google or set a password in Settings.',
  'Google-inloggen is nog niet geconfigureerd op deze server.':
    'Google sign-in is not configured on this server yet.',
  'Google-verificatie mislukt of verlopen. Probeer het opnieuw.':
    'Google verification failed or expired. Please try again.',
  'Google-koppeling is niet beschikbaar.': 'Google account linking is not available.',
  'Google-verificatie mislukt. Probeer het opnieuw.':
    'Google verification failed. Please try again.',
  'Dit Google-account is al gekoppeld aan een ander account.':
    'This Google account is already linked to another account.',
  'Maak eerst een account om Google te koppelen.':
    'Create an account first to link Google.',
  'Maak eerst een account om een wachtwoord in te stellen.':
    'Create an account first to set a password.',
  'Stel eerst een wachtwoord in voordat je Google ontkoppelt.':
    'Set a password before unlinking Google.',
  'Niet beschikbaar zonder account.': 'Not available without an account.',
  'Log in om een bio in te stellen.': 'Sign in to set a bio.',
  'Log eerst in om door te gaan.': 'Please sign in first to continue.',
  'Log in om berichtsuggesties te gebruiken.': 'Sign in to use reply suggestions.',
  'Geen internetverbinding.': 'No internet connection.',
  'Oproep niet gevonden.': 'Call not found.',
  'Je hebt je dagelijkse berichtenlimiet bereikt.': 'You have reached your daily message limit.',
  'Je hebt je dagelijkse beltijdlimiet bereikt.': 'You have reached your daily call time limit.',
  'Dit gesprek is bevroren omdat een gebruiker is geblokkeerd.':
    'This conversation is frozen because a user is blocked.',
  'Deze chat is bevroren omdat een van jullie de ander heeft geblokkeerd.':
    'This chat is frozen because one of you has blocked the other.',
  'Je kunt geen chat starten omdat een van jullie de ander heeft geblokkeerd.':
    'You cannot start a chat because one of you has blocked the other.',
  'Je kunt jezelf niet blokkeren.': 'You cannot block yourself.',
  'Je kunt jezelf niet melden.': 'You cannot report yourself.',
  'Je kunt jezelf niet rapporteren.': 'You cannot report yourself.',
  'Ongeldige gebruiker.': 'Invalid user.',
  'Gebruiker niet gevonden.': 'User not found.',
  'Aanvraag niet gevonden.': 'Request not found.',
  'Dit account bestaat niet of is momenteel niet vastgezet.':
    'This account does not exist or is not currently suspended.',
  'Er staat al een aanvraag open voor dit account. Een beheerder beoordeelt je aanvraag.':
    'There is already an open request for this account. An administrator will review it.',
  'Standaard verificatie kan niet worden aangepast.':
    'Default verification cannot be modified.',
  'Voeg minstens één andere gebruiker toe.': 'Add at least one other user.',
  'De publieke groepschat kan niet worden verwijderd.':
    'The public group chat cannot be deleted.',
  'Niet geautoriseerd.': 'Unauthorized.',
  'Verboden toegang.': 'Access denied.',
  'Log eerst in.': 'Please sign in first.',
  'Wachtwoord is te kort.': 'Password is too short.',
  'Wachtwoord is te lang.': 'Password is too long.',
  'Wachtwoorden komen niet overeen.': 'Passwords do not match.',
  'Naam is verplicht.': 'Name is required.',
  'Bericht is leeg.': 'Message is empty.',
  'Bericht mag niet leeg zijn.': 'Message cannot be empty.',
  'Bericht is te lang.': 'Message is too long.',
  'Dit bericht is al verwijderd.': 'This message has already been deleted.',
  'Dit bericht bestaat niet meer of is al verwijderd.':
    'This message no longer exists or has already been deleted.',
  'De bijlage kon niet worden verwerkt. Probeer het opnieuw.':
    'Could not process the attachment. Please try again.',
  'Je kunt alleen je eigen berichten bewerken.': 'You can only edit your own messages.',
  'Je kunt alleen je eigen berichten verwijderen.': 'You can only delete your own messages.',
  'Ongeldige emoji.': 'Invalid emoji.',
  'Maximaal aantal verschillende reacties bereikt.':
    'Maximum number of different reactions reached.',
  'Geen geldige afbeelding ontvangen.': 'No valid image received.',
  'Ongeldige afbeeldingsinhoud.': 'Invalid image content.',
  'Afbeelding kon niet worden gecontroleerd.': 'Could not verify image.',
  'Geen geldige bestanden ontvangen.': 'No valid files received.',
  'Geef een prompt op om een afbeelding te genereren.':
    'Enter a prompt to generate an image.',
  'Geen geldige reactiesuggesties ontvangen van AI.':
    'No valid reply suggestions received from AI.',
  'Ongeldig afbeeldingsformaat voor sticker.': 'Invalid image format for sticker.',
  'Ongeldige of te grote sticker-afbeelding.': 'Invalid or oversized sticker image.',
  'Sticker opslaan mislukt.': 'Failed to save sticker.',
  'Sticker kon niet worden opgeslagen op de server.':
    'Could not save sticker on the server.',
  'Sticker kon niet worden opgeslagen.': 'Could not save sticker.',
  'Ongeldig stickerbestand.': 'Invalid sticker file.',
  'Ongeldige afbeeldingsinhoud voor sticker.': 'Invalid image content for sticker.',
  'Sticker kon niet worden gecontroleerd.': 'Could not verify sticker.',
  'Ongeldige sticker-URL.': 'Invalid sticker URL.',
  'Sticker niet gevonden.': 'Sticker not found.',
  'Maximum aantal stickers bereikt.': 'Maximum number of stickers reached.',
  'Afbeelding kon niet worden gegenereerd.': 'Could not generate image.',
  'Rapportage kon niet worden verstuurd.': 'Could not submit report.',
  'Verzoek kon niet worden verstuurd.': 'Could not submit request.',
  'Groepsnaam is verplicht.': 'Group name is required.',
  'Je hebt geen rechten om dit te doen.': 'You do not have permission to do this.',
};

export function translateServerMessage(message: string | undefined | null, fallbackEn?: string): string {
  const raw = typeof message === 'string' ? message.trim() : '';
  if (!raw) {
    return fallbackEn ?? tr('Er ging iets mis.', 'Something went wrong.');
  }
  if (activeLanguage !== 'en') {
    return raw;
  }
  const exact = EXACT_SERVER_TRANSLATIONS[raw];
  if (exact) {
    return exact;
  }
  const minPwMatch = raw.match(/^Wachtwoord moet minimaal (\d+) tekens lang zijn\.$/);
  if (minPwMatch) {
    return `Password must be at least ${minPwMatch[1]} characters long.`;
  }
  const cannotBlockMatch = raw.match(/^(.+) kan niet geblokkeerd worden\.$/);
  if (cannotBlockMatch) {
    return `${cannotBlockMatch[1]} cannot be blocked.`;
  }
  const cannotDeleteMatch = raw.match(/^(.+) kan niet verwijderd worden\.$/);
  if (cannotDeleteMatch) {
    return `${cannotDeleteMatch[1]} cannot be deleted.`;
  }
  const isBlockedMatch = raw.match(/^(.+) is geblokkeerd\.$/);
  if (isBlockedMatch) {
    return `${isBlockedMatch[1]} is blocked.`;
  }
  const callFullMatch = raw.match(
    /^Dit gesprek zit vol \(maximaal (\d+) deelnemers tegelijk\)\.$/,
  );
  if (callFullMatch) {
    return `This call is full (maximum ${callFullMatch[1]} participants at once).`;
  }
  if (raw.startsWith('GEMINI_API_KEY is niet geconfigureerd.')) {
    return 'GEMINI_API_KEY is not configured on the server.';
  }
  return raw;
}

export function applyDocumentLanguage(lang: Language): void {
  if (typeof document === 'undefined') {
    return;
  }
  document.documentElement.lang = lang;
  const desc = META_DESCRIPTIONS[lang];
  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc) {
    metaDesc.setAttribute('content', desc);
  }
  const ogDesc = document.querySelector('meta[property="og:description"]');
  if (ogDesc) {
    ogDesc.setAttribute('content', desc);
  }
}
