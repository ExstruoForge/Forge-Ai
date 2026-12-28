import { useEffect, useState, type FormEvent } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import ForgeBotVoice from './ForgeBotVoice';

type Message = {
  role: 'user' | 'assistant';
  content: string;
};

type AuthMode = 'signin' | 'signup' | 'forgot' | 'recovery';

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);

  const [authMode, setAuthMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');

  const [message, setMessage] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let mounted = true;

    const {
      data: { subscription }
    } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (!mounted) return;

      setSession(newSession);

      if (event === 'PASSWORD_RECOVERY') {
        setAuthMode('recovery');
        setAuthError('');
        setAuthNotice('Choose a new password for your account.');
      }

      if (event === 'SIGNED_OUT') {
        setMessages([]);
        setMessage('');
      }
    });

    supabase.auth.getSession().then(({ data, error }) => {
      if (!mounted) return;

      if (error) {
        setAuthError(error.message);
      }

      setSession(data.session);
      setCheckingSession(false);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  function changeAuthMode(mode: AuthMode) {
    setAuthMode(mode);
    setPassword('');
    setConfirmPassword('');
    setAuthError('');
    setAuthNotice('');
  }

  async function handleAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setAuthError('');
    setAuthNotice('');
    setAuthLoading(true);

    try {
      if (authMode === 'signup') {
        if (password.length < 6) {
          throw new Error('Your password must be at least 6 characters.');
        }

        if (password !== confirmPassword) {
          throw new Error('Your passwords do not match.');
        }

        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password
        });

        if (error) throw error;

        if (data.session) {
          setAuthNotice('Your account has been created successfully!');
        } else {
          setAuthNotice(
            'Account created! Check your email for a confirmation link before signing in.'
          );
          setAuthMode('signin');
        }
      } else if (authMode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password
        });

        if (error) throw error;
      } else if (authMode === 'forgot') {
        const { error } = await supabase.auth.resetPasswordForEmail(
          email.trim(),
          {
            redirectTo: window.location.origin
          }
        );

        if (error) throw error;

        setAuthNotice(
          'If an account exists for that email, a password reset link has been sent.'
        );
      } else if (authMode === 'recovery') {
        if (password.length < 6) {
          throw new Error('Your password must be at least 6 characters.');
        }

        if (password !== confirmPassword) {
          throw new Error('Your passwords do not match.');
        }

        const { error } = await supabase.auth.updateUser({
          password
        });

        if (error) throw error;

        setAuthNotice('Your password has been updated successfully.');
        setAuthMode('signin');
        setPassword('');
        setConfirmPassword('');
      }
    } catch (error) {
      setAuthError(
        error instanceof Error ? error.message : 'Something went wrong.'
      );
    } finally {
      setAuthLoading(false);
    }
  }

  async function signInWithGoogle() {
    setAuthError('');
    setAuthNotice('');
    setAuthLoading(true);

    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin
        }
      });

      if (error) throw error;
    } catch (error) {
      setAuthError(
        error instanceof Error ? error.message : 'Google sign-in failed.'
      );
      setAuthLoading(false);
    }
  }

  async function signOut() {
    const { error } = await supabase.auth.signOut();

    if (error) {
      setAuthError(error.message);
    }
  }

  async function sendMessage() {
    if (!message.trim() || loading || !session) return;

    const userMessage: Message = {
      role: 'user',
      content: message.trim()
    };

    const updated = [...messages, userMessage];

    setMessages(updated);
    setMessage('');
    setLoading(true);

    try {
      const { data, error } = await supabase.functions.invoke(
        'forge-chat',
        {
          body: { messages: updated },
          headers: {
            Authorization: `Bearer ${session.access_token}`
          }
        }
      );

      if (error) throw error;

      const reply = data?.choices?.[0]?.message?.content;

      if (!reply) {
        throw new Error('Forge returned an empty response.');
      }

      setMessages([
        ...updated,
        { role: 'assistant', content: reply }
      ]);
    } catch (error) {
      console.error(error);

      setMessages([
        ...updated,
        {
          role: 'assistant',
          content: 'I could not connect. Please check the Forge AI backend.'
        }
      ]);
    } finally {
      setLoading(false);
    }
  }

  if (checkingSession) {
    return (
      <main className="app auth-screen">
        <h1>FORGE AI</h1>
        <p>Checking your account...</p>
      </main>
    );
  }

  if (!session) {
    const titles: Record<AuthMode, string> = {
      signin: 'Welcome back',
      signup: 'Create your account',
      forgot: 'Reset your password',
      recovery: 'Choose a new password'
    };

    return (
      <main className="app auth-screen">
        <section className="auth-card">
          <header className="auth-header">
            <h1>FORGE AI</h1>
            <p>FACIENDO DISCIMUS</p>
          </header>

          <h2>{titles[authMode]}</h2>

          <p className="auth-description">
            {authMode === 'signin' && 'Sign in to continue to Forge AI.'}
            {authMode === 'signup' && 'Join Forge AI and create your account.'}
            {authMode === 'forgot' && 'Enter your email to receive a reset link.'}
            {authMode === 'recovery' && 'Create a new password for your account.'}
          </p>

          <form className="auth-form" onSubmit={handleAuth}>
            {authMode !== 'recovery' && (
              <input
                type="email"
                placeholder="Email address"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                autoComplete="email"
              />
            )}

            {authMode !== 'forgot' && (
              <input
                type="password"
                placeholder={
                  authMode === 'recovery' ? 'New password' : 'Password'
                }
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                minLength={6}
                autoComplete={
                  authMode === 'signin'
                    ? 'current-password'
                    : 'new-password'
                }
              />
            )}

            {(authMode === 'signup' || authMode === 'recovery') && (
              <input
                type="password"
                placeholder="Confirm password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
                minLength={6}
                autoComplete="new-password"
              />
            )}

            {authError && (
              <div className="auth-error">{authError}</div>
            )}

            {authNotice && (
              <div className="auth-notice">{authNotice}</div>
            )}

            <button type="submit" disabled={authLoading}>
              {authLoading
                ? 'Please wait...'
                : authMode === 'signin'
                  ? 'Sign In'
                  : authMode === 'signup'
                    ? 'Create Account'
                    : authMode === 'forgot'
                      ? 'Send Reset Link'
                      : 'Update Password'}
            </button>
          </form>

          {authMode === 'signin' && (
            <>
              <button
                className="google-button"
                type="button"
                onClick={signInWithGoogle}
                disabled={authLoading}
              >
                Continue with Google
              </button>

              <button
                className="text-button"
                type="button"
                onClick={() => changeAuthMode('forgot')}
              >
                Forgot your password?
              </button>

              <p className="auth-switch">
                Don't have an account?{' '}
                <button
                  className="text-button"
                  type="button"
                  onClick={() => changeAuthMode('signup')}
                >
                  Sign up
                </button>
              </p>
            </>
          )}

          {authMode === 'signup' && (
            <p className="auth-switch">
              Already have an account?{' '}
              <button
                className="text-button"
                type="button"
                onClick={() => changeAuthMode('signin')}
              >
                Sign in
              </button>
            </p>
          )}

          {authMode === 'forgot' && (
            <button
              className="text-button"
              type="button"
              onClick={() => changeAuthMode('signin')}
            >
              Back to sign in
            </button>
          )}

          {authMode === 'recovery' && (
            <button
              className="text-button"
              type="button"
              onClick={() => changeAuthMode('signin')}
            >
              Back to sign in
            </button>
          )}
        </section>
      </main>
    );
  }

  return (
    <main className="app">
      <header className="chat-header">
        <div>
          <h1>FORGE AI</h1>
          <p>FACIENDO DISCIMUS</p>
        </div>

        <div className="account-controls">
          <span>{session.user.email}</span>
          <button onClick={signOut}>Sign Out</button>
        </div>
      </header>

      <ForgeBotVoice supabase={supabase} />

      <section className="chat">
        {messages.map((msg, index) => (
          <div className={msg.role} key={index}>
            {msg.role === 'assistant' ? (
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {msg.content}
              </ReactMarkdown>
            ) : (
              msg.content
            )}
          </div>
        ))}

        {loading && (
          <div className="assistant">Forge is thinking...</div>
        )}
      </section>

      <footer>
        <input
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') sendMessage();
          }}
          placeholder="Message Forge AI..."
        />

        <button onClick={sendMessage} disabled={loading}>
          Send
        </button>
      </footer>
    </main>
  );
}
