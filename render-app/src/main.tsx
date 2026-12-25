import { errorMessage } from './lib/errors';
import { displayText } from './lib/text';
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Eye, EyeOff, KeyRound, Lock, Mail } from 'lucide-react';
import { setUiLanguage, uiLanguage } from './lib/i18n';
import { localToday } from './lib/dates';
import { translateScreen } from './lib/dom-translation';
import { passwordStrength } from './features/security/password-strength';
import { protections } from './features/security/protections';
import { needsSecondStep, verifiedTotp, verifyCode } from './features/security/mfa';
import type { Session } from '@supabase/supabase-js';
import { supabase, configured } from './lib/client';
const Budget = lazy(() => import('./app/Budget'));
import './styles/style.css';
import './styles/workspace.css';
import ErrorBoundary from './app/ErrorBoundary';

// Point d'entrée : connexion, création de compte, double authentification, puis chargement de l'app.

// The sign-in screen speaks the language last chosen on this device (or the browser's), before any account is open.
function storedLanguage() {
  try {
    const saved = JSON.parse(localStorage.getItem('horizon.preferences') || '{}').language;
    if (saved) return String(saved);
  } catch {
    /* langue du navigateur */
  }
  return navigator.language.slice(0, 2);
}
const rememberedEmail = () => {
  try {
    return localStorage.getItem('horizon.lastEmail') || '';
  } catch {
    return '';
  }
};
const rememberEmail = (email: string) => {
  try {
    localStorage.setItem('horizon.lastEmail', email);
  } catch {
    /* facultatif */
  }
};
type Mode = 'login' | 'signup' | 'reset' | 'magic' | 'update-password';
const titles: Record<Mode, string> = {
  login: 'Ravi de vous retrouver.',
  signup: 'Un foyer, une vision claire.',
  reset: 'Réinitialiser le mot de passe.',
  magic: 'Connexion par e-mail.',
  'update-password': 'Choisir un nouveau mot de passe.',
};
function StrengthMeter({ password, email }: { password: string; email: string }) {
  const s = passwordStrength(password, email);
  return (
    <div className="strength" data-score={s.score} aria-live="polite">
      <div className="strength-bar">
        <i style={{ width: `${password ? (s.score + 1) * 20 : 0}%` }} />
      </div>
      <small>
        <b>{s.label}</b> · {s.hint}
      </small>
    </div>
  );
}
function TrustLine() {
  const [open, setOpen] = useState(false);
  return (
    <div className="auth-trust">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Lock size={13} />
        <span>Connexion chiffrée · Données en Europe · Aucun accès à votre banque</span>
      </button>
      {open && (
        <ul>
          {protections.map((p) => (
            <li key={p.title}>
              <b>{p.title}</b> {p.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
function SecondStep({ onSignOut }: { onSignOut: () => void }) {
  const [code, setCode] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice('');
    try {
      const [factor] = await verifiedTotp();
      if (!factor) throw Error('Aucune application d’authentification n’est liée à ce compte.');
      await verifyCode(factor.id, code);
    } catch (err) {
      setNotice(errorMessage(err));
      setBusy(false);
    }
  }
  return (
    <div className="auth">
      <div className="authbox">
        <div className="authbrand">
          <div className="brandmark">
            h<span>.</span>
          </div>
          <span>horizon</span>
        </div>
        <h1>Vérification en deux étapes.</h1>
        <p>Saisissez le code à 6 chiffres affiché par votre application d’authentification.</p>
        <form onSubmit={submit}>
          <label>
            Code de vérification
            <input
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]{6,7}"
              maxLength={7}
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
            />
          </label>
          {notice && (
            <div className="authnotice" role="status">
              {displayText(notice)}
            </div>
          )}
          <button className="primary wide" disabled={busy || code.replace(/\s/g, '').length !== 6}>
            {busy ? 'Patientez…' : 'Vérifier'}
          </button>
        </form>
        <p className="authswitch">
          <button onClick={onSignOut}>Se connecter avec un autre compte</button>
        </p>
        <TrustLine />
      </div>
    </div>
  );
}
function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [secondStep, setSecondStep] = useState<boolean | null>(null);
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState(rememberedEmail);
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false),
    [firstName, setFirstName] = useState(''),
    [lastName, setLastName] = useState(''),
    [birthDate, setBirthDate] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      setReady(true);
      if (event === 'PASSWORD_RECOVERY') {
        setMode('update-password');
        setPassword('');
        setPasswordConfirm('');
      }
    });
    supabase.auth
      .getSession()
      .then(({ data }) => {
        setSession(data.session);
        setReady(true);
      })
      .catch(() => setReady(true));
    return () => subscription.unsubscribe();
  }, []);
  // An account protected by an authenticator app opens only once its code has been given in this session.
  const token = session?.access_token,
    account = session?.user.id,
    checkedAccount = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!token) {
      setSecondStep(null);
      return;
    }
    let live = true;
    // The hourly token renewal checks again behind the scenes: hiding the app would lose what is being typed.
    if (checkedAccount.current !== account) setSecondStep(null);
    checkedAccount.current = account;
    void needsSecondStep().then((v) => {
      if (live) setSecondStep(v);
    });
    return () => {
      live = false;
    };
  }, [token, account]);
  const signedIn = Boolean(session) && mode !== 'update-password';
  useEffect(() => {
    if (signedIn && secondStep === false) return;
    setUiLanguage(storedLanguage());
    translateScreen(uiLanguage());
  }, [signedIn, secondStep]);
  const go = (next: Mode) => {
    setMode(next);
    setPassword('');
    setPasswordConfirm('');
    setShowPassword(false);
    setNotice('');
  };
  const isInvite = new URLSearchParams(window.location.search).has('invite');
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice('');
    try {
      if (mode === 'reset') {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/`,
        });
        if (error) throw error;
        setMode('login');
        setNotice('Si un compte correspond à cette adresse, un lien de réinitialisation va être envoyé.');
        return;
      }
      if (mode === 'magic') {
        const { error } = await supabase.auth.signInWithOtp({
          email,
          options: { shouldCreateUser: false, emailRedirectTo: window.location.href },
        });
        if (error && !/signups? not allowed|not found/i.test(error.message)) throw error;
        rememberEmail(email);
        setNotice(
          'Si un compte correspond à cette adresse, un lien de connexion vient d’être envoyé. Ouvrez-le sur cet appareil : il est valable une heure et ne sert qu’une fois.',
        );
        return;
      }
      if (mode === 'update-password') {
        if (password.length < 12) throw Error('Choisissez un mot de passe d’au moins 12 caractères.');
        if (password !== passwordConfirm) throw Error('Les deux mots de passe ne correspondent pas.');
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw error;
        const { error: signOutError } = await supabase.auth.signOut({ scope: 'global' });
        if (signOutError) await supabase.auth.signOut({ scope: 'local' });
        setPassword('');
        setPasswordConfirm('');
        setMode('login');
        setNotice('Mot de passe modifié. Reconnectez-vous.');
        return;
      }
      if (mode === 'signup' && password.length < 12)
        throw Error('Choisissez un mot de passe d’au moins 12 caractères.');
      const result =
        mode === 'login'
          ? await supabase.auth.signInWithPassword({ email, password })
          : await supabase.auth.signUp({
              email,
              password,
              options: {
                emailRedirectTo: window.location.href,
                data: {
                  first_name: firstName.trim(),
                  last_name: lastName.trim(),
                  full_name: [firstName.trim(), lastName.trim()].filter(Boolean).join(' '),
                  date_of_birth: birthDate || null,
                },
              },
            });
      if (result.error)
        throw Error(
          /invalid login credentials/i.test(result.error.message)
            ? 'Adresse e-mail ou mot de passe incorrect.'
            : errorMessage(result.error),
        );
      rememberEmail(email);
      if (mode === 'signup' && !result.data.session)
        setNotice(
          'Si votre inscription est acceptée, consultez votre messagerie pour confirmer votre adresse.',
        );
    } catch (err) {
      setNotice(errorMessage(err, 'La demande n’a pas abouti. Réessayez.'));
    } finally {
      setBusy(false);
    }
  }
  async function googleLogin() {
    setBusy(true);
    setNotice('');
    try {
      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/auth/v1/settings`, {
        headers: { apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY },
      });
      if (!response.ok) throw new Error('Impossible de vérifier la connexion Google. Réessayez plus tard.');
      const settings = await response.json();
      if (!settings.external?.google)
        throw new Error(
          'La connexion Google est en cours de configuration. Utilisez votre adresse e-mail et votre mot de passe en attendant.',
        );
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.href },
      });
      if (error) throw error;
    } catch (err) {
      setNotice(errorMessage(err));
      setBusy(false);
    }
  }
  /** Leaves this device only (another button closes every session), and says so when it could not. */
  async function leave() {
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (!error) go('login');
    else
      window.alert(
        displayText('Déconnexion impossible pour le moment. Vérifiez votre connexion, puis réessayez.'),
      );
  }
  if (!configured)
    return (
      <div className="auth">
        <h1>Configuration manquante</h1>
        <p>Les paramètres Supabase ne sont pas configurés.</p>
      </div>
    );
  // Changing a forgotten password also needs the second step on a protected account.
  if (!ready || (session && secondStep === null)) return <div className="auth">Chargement…</div>;
  if (session && secondStep) return <SecondStep onSignOut={() => void leave()} />;
  if (session && signedIn)
    return (
      <Suspense
        fallback={
          <div className="auth" role="status">
            Chargement de votre foyer…
          </div>
        }
      >
        <Budget key={session.user.id} user={session.user} onSignOut={() => void leave()} />
      </Suspense>
    );
  const withPassword = mode === 'login' || mode === 'signup' || mode === 'update-password';
  return (
    <div className="auth">
      <div className="authbox">
        <div className="authbrand">
          <div className="brandmark">
            h<span>.</span>
          </div>
          <span>horizon</span>
          <span className="overline">Votre espace budget</span>
        </div>
        <h1>{titles[mode]}</h1>
        <p>
          {mode === 'login'
            ? isInvite
              ? 'Connectez-vous pour rejoindre le foyer qui vous a invité.'
              : 'Connectez-vous pour retrouver votre budget.'
            : mode === 'signup'
              ? isInvite
                ? 'Créez votre compte pour rejoindre le foyer qui vous a invité.'
                : 'Créez votre compte pour commencer à suivre votre budget.'
              : mode === 'reset'
                ? 'Recevez un lien sécurisé pour créer un nouveau mot de passe.'
                : mode === 'magic'
                  ? 'Recevez un lien de connexion à usage unique, sans mot de passe.'
                  : 'Saisissez un nouveau mot de passe pour protéger votre compte.'}
        </p>
        <form onSubmit={submit}>
          {mode === 'signup' && (
            <>
              <div className="auth-row">
                <label>
                  Prénom <span className="optional">(facultatif)</span>
                  <input
                    autoComplete="given-name"
                    maxLength={60}
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                  />
                </label>
                <label>
                  Nom <span className="optional">(facultatif)</span>
                  <input
                    autoComplete="family-name"
                    maxLength={60}
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                  />
                </label>
              </div>
              <label>
                Date de naissance <span className="optional">(facultative)</span>
                <input
                  type="date"
                  max={localToday()}
                  autoComplete="bday"
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                />
              </label>
            </>
          )}
          {mode !== 'update-password' && (
            <label>
              Adresse e-mail
              <input
                type="email"
                autoComplete={mode === 'login' || mode === 'magic' ? 'username' : 'email'}
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
          )}
          {withPassword && (
            <>
              <label>
                <span className="label-line">
                  Mot de passe
                  {mode === 'login' && (
                    <button type="button" className="inline-link" onClick={() => go('reset')}>
                      Mot de passe oublié ?
                    </button>
                  )}
                </span>
                <div className="password-field">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    required
                    minLength={mode === 'login' ? 6 : 12}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    aria-label={displayText(
                      showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe',
                    )}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </label>
              {mode !== 'login' && <StrengthMeter password={password} email={email} />}
              {mode === 'update-password' && (
                <label>
                  Confirmer le nouveau mot de passe
                  <input
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={12}
                    value={passwordConfirm}
                    onChange={(e) => setPasswordConfirm(e.target.value)}
                  />
                </label>
              )}
            </>
          )}
          {notice && (
            <div className="authnotice" role="status">
              {displayText(notice)}
            </div>
          )}
          <button className="primary wide" disabled={busy}>
            {busy
              ? 'Patientez…'
              : mode === 'login'
                ? 'Se connecter'
                : mode === 'signup'
                  ? 'Créer mon compte'
                  : mode === 'reset'
                    ? 'Envoyer le lien'
                    : mode === 'magic'
                      ? 'Recevoir le lien de connexion'
                      : 'Modifier le mot de passe'}
          </button>
        </form>
        {(mode === 'login' || mode === 'signup' || mode === 'magic') && (
          <>
            <div className="oauth-separator">
              <span>ou</span>
            </div>
            <div className="quick-logins">
              <button
                className="google-login"
                type="button"
                onClick={googleLogin}
                disabled={busy}
                aria-label="Continuer avec Google"
              >
                <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.09-1.93 3.27-4.77 3.27-8.1z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.65l-3.57-2.77c-.98.66-2.24 1.06-3.71 1.06-2.87 0-5.3-1.94-6.17-4.54H2.15v2.84A11 11 0 0 0 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.83 14.1A6.6 6.6 0 0 1 5.48 12c0-.73.13-1.44.35-2.1V7.06H2.15A11 11 0 0 0 1 12c0 1.77.42 3.45 1.15 4.94l3.68-2.84z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.36c1.62 0 3.07.56 4.22 1.64l3.15-3.15A10.98 10.98 0 0 0 12 1a11 11 0 0 0-9.85 6.06L5.83 9.9C6.7 7.3 9.13 5.36 12 5.36z"
                  />
                </svg>
                <span>Google</span>
              </button>
              {mode === 'magic' ? (
                <button className="google-login" type="button" disabled={busy} onClick={() => go('login')}>
                  <KeyRound size={17} />
                  <span>Mot de passe</span>
                </button>
              ) : (
                <button className="google-login" type="button" disabled={busy} onClick={() => go('magic')}>
                  <Mail size={17} />
                  <span>Lien par e-mail</span>
                </button>
              )}
            </div>
          </>
        )}
        <p className="authswitch">
          {mode === 'login' || mode === 'magic' ? (
            <>
              Pas encore de compte ? <button onClick={() => go('signup')}>Créer un compte</button>
            </>
          ) : mode === 'update-password' ? null : (
            <>
              Déjà un compte ? <button onClick={() => go('login')}>Se connecter</button>
            </>
          )}
        </p>
        <TrustLine />
      </div>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
