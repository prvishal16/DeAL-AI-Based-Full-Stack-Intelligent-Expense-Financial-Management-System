import type { AuthLanguage } from './types';

export interface AuthCopy {
  languageName: string;
  welcomeEyebrow: string;
  welcomeHeadline: string;
  welcomeSubtitle: string;
  createAccount: string;
  signIn: string;
  useWithoutAccount: string;
  localNote: string;
  privacy: string;
  terms: string;
  signInTitle: string;
  signInSubtitle: string;
  signUpTitle: string;
  signUpSubtitle: string;
  email: string;
  password: string;
  name: string;
  confirmPassword: string;
  show: string;
  hide: string;
  forgotPassword: string;
  newHere: string;
  haveAccount: string;
  or: string;
  continueWithGoogle: string;
  googleUnavailable: string;
  googleNote: string;
  signInButton: string;
  createAccountButton: string;
  back: string;
  nameHint: string;
  passwordHint: string;
  passwordMismatch: string;
  recoveryTitle: string;
  recoverySubtitle: string;
  recoveryWarning: string;
  copyCodes: string;
  copied: string;
  downloadCodes: string;
  openApp: string;
  resetTitle: string;
  resetSubtitle: string;
  sendResetCode: string;
  recoveryCode: string;
  newPassword: string;
  resetButton: string;
  resetDone: string;
  resetDoneSubtitle: string;
  backToSignIn: string;
  recoveryNote: string;
  stepEmail: string;
  stepReset: string;
  localOnly: string;
  formError: string;
}

export const AUTH_COPY: Record<AuthLanguage, AuthCopy> = {
  en: {
    languageName: 'English',
    welcomeEyebrow: 'Private expense tracking',
    welcomeHeadline: 'Your money, made simple.',
    welcomeSubtitle: 'Scan a receipt in seconds. Understand where every euro goes. All without sending your private data to a server.',
    createAccount: 'Create free account',
    signIn: 'Sign in',
    useWithoutAccount: 'Use without an account',
    localNote: 'Everything stays on this device. No bank connection. No cloud required.',
    privacy: 'Privacy',
    terms: 'Terms',
    signInTitle: 'Welcome back',
    signInSubtitle: 'Sign in to open your local ledger.',
    signUpTitle: 'Create your account',
    signUpSubtitle: 'One account keeps your data separate on this device.',
    email: 'Email',
    password: 'Password',
    name: 'Name',
    confirmPassword: 'Confirm password',
    show: 'Show password',
    hide: 'Hide password',
    forgotPassword: 'Forgot password?',
    newHere: 'New here?',
    haveAccount: 'Already have an account?',
    or: 'or',
    continueWithGoogle: 'Continue with Google',
    googleUnavailable: 'Google sign-in is not configured yet. Add VITE_GOOGLE_CLIENT_ID to enable it.',
    googleNote: 'Google sign-in is verified in your browser only. No token is sent to a DeAl server, so no server-side verification happens.',
    signInButton: 'Sign in',
    createAccountButton: 'Create account',
    back: 'Back',
    nameHint: 'Shown on your dashboard.',
    passwordHint: 'Use at least 8 characters with one letter and one number.',
    passwordMismatch: 'Passwords do not match.',
    recoveryTitle: 'Save your recovery codes',
    recoverySubtitle: 'These codes are shown once. Each one can reset your password one time.',
    recoveryWarning: 'Without a recovery code or Google, a forgotten password cannot be reset. DeAl has no server.',
    copyCodes: 'Copy codes',
    copied: 'Copied',
    downloadCodes: 'Download as text',
    openApp: 'Open DeAl',
    resetTitle: 'Reset your password',
    resetSubtitle: 'Use one saved recovery code to set a new password.',
    sendResetCode: 'Use a recovery code',
    recoveryCode: 'Recovery code',
    newPassword: 'New password',
    resetButton: 'Set new password',
    resetDone: 'Password updated',
    resetDoneSubtitle: 'You are signed in. Keep the remaining recovery codes somewhere safe.',
    backToSignIn: 'Back to sign in',
    recoveryNote: 'Recovery codes were shown when you created the account. If they were emailed to you, check that inbox.',
    stepEmail: 'Step 1 of 2',
    stepReset: 'Step 2 of 2',
    localOnly: 'Stored on this device',
    formError: 'Something went wrong. Try again.',
  },
  de: {
    languageName: 'Deutsch',
    welcomeEyebrow: 'Private Ausgabenverwaltung',
    welcomeHeadline: 'Dein Geld, einfach gemacht.',
    welcomeSubtitle: 'Beleg scannen, Ausgaben verstehen. Alles bleibt auf deinem Gerät und wird nicht an einen Server geschickt.',
    createAccount: 'Kostenloses Konto erstellen',
    signIn: 'Anmelden',
    useWithoutAccount: 'Ohne Konto fortfahren',
    localNote: 'Alles bleibt auf diesem Gerät. Keine Bankverbindung. Keine Cloud nötig.',
    privacy: 'Datenschutz',
    terms: 'Bedingungen',
    signInTitle: 'Willkommen zurück',
    signInSubtitle: 'Melde dich an, um dein lokales Kassenbuch zu öffnen.',
    signUpTitle: 'Konto erstellen',
    signUpSubtitle: 'Ein Konto trennt deine Daten auf diesem Gerät.',
    email: 'E-Mail',
    password: 'Passwort',
    name: 'Name',
    confirmPassword: 'Passwort bestätigen',
    show: 'Passwort anzeigen',
    hide: 'Passwort verbergen',
    forgotPassword: 'Passwort vergessen?',
    newHere: 'Neu hier?',
    haveAccount: 'Schon ein Konto?',
    or: 'oder',
    continueWithGoogle: 'Mit Google fortfahren',
    googleUnavailable: 'Google-Anmeldung ist noch nicht eingerichtet. VITE_GOOGLE_CLIENT_ID hinzufügen.',
    googleNote: 'Die Google-Anmeldung wird nur im Browser geprüft. Es wird kein Token an einen DeAl-Server gesendet.',
    signInButton: 'Anmelden',
    createAccountButton: 'Konto erstellen',
    back: 'Zurück',
    nameHint: 'Erscheint auf deinem Dashboard.',
    passwordHint: 'Mindestens 8 Zeichen mit einem Buchstaben und einer Zahl.',
    passwordMismatch: 'Die Passwörter stimmen nicht überein.',
    recoveryTitle: 'Wiederherstellungscodes speichern',
    recoverySubtitle: 'Diese Codes werden nur einmal angezeigt. Jeder Code setzt einmal ein neues Passwort.',
    recoveryWarning: 'Ohne Wiederherstellungscode oder Google lässt sich ein vergessenes Passwort nicht zurücksetzen. DeAl hat keinen Server.',
    copyCodes: 'Codes kopieren',
    copied: 'Kopiert',
    downloadCodes: 'Als Text herunterladen',
    openApp: 'DeAl öffnen',
    resetTitle: 'Passwort zurücksetzen',
    resetSubtitle: 'Setze mit einem gespeicherten Code ein neues Passwort.',
    sendResetCode: 'Wiederherstellungscode verwenden',
    recoveryCode: 'Wiederherstellungscode',
    newPassword: 'Neues Passwort',
    resetButton: 'Neues Passwort speichern',
    resetDone: 'Passwort aktualisiert',
    resetDoneSubtitle: 'Du bist angemeldet. Bewahre die restlichen Codes sicher auf.',
    backToSignIn: 'Zurück zur Anmeldung',
    recoveryNote: 'Die Codes wurden bei der Kontoerstellung angezeigt. Falls sie per E-Mail kamen, prüfe dein Postfach.',
    stepEmail: 'Schritt 1 von 2',
    stepReset: 'Schritt 2 von 2',
    localOnly: 'Auf diesem Gerät gespeichert',
    formError: 'Etwas ist schiefgelaufen. Versuche es erneut.',
  },
};
