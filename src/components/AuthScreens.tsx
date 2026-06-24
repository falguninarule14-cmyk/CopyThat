import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { RecaptchaVerifier } from 'firebase/auth';
import { ref, get } from 'firebase/database';
import { auth, db } from '../firebase';
import { Lock, Mail, User, Shield, ArrowRight, Phone, Check, X, Loader2 } from 'lucide-react';

// Password strength interface
interface PasswordChecks {
  length: boolean;
  number: boolean;
  uppercase: boolean;
  special: boolean;
}

// Custom Password Strength Indicator
function PasswordStrengthMeter({ password, checks }: { password: string; checks: PasswordChecks }) {
  if (!password) return null;

  const passedCount = Object.values(checks).filter(Boolean).length;
  let barColor = 'var(--danger)';
  let label = 'Weak Passphrase';

  if (passedCount === 3) {
    barColor = '#f59e0b'; // Amber/Orange
    label = 'Medium Strength';
  } else if (passedCount === 4) {
    barColor = 'var(--success)';
    label = 'Strong & Secure';
  }

  return (
    <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', fontWeight: 600 }}>
        <span style={{ color: barColor }}>{label}</span>
        <span style={{ color: 'var(--text-secondary)' }}>{passedCount}/4 verified</span>
      </div>
      <div style={{ width: '100%', height: '4px', backgroundColor: 'var(--border-color-solid)', borderRadius: '2px', overflow: 'hidden' }}>
        <div style={{ width: `${(passedCount / 4) * 100}%`, height: '100%', backgroundColor: barColor, transition: 'all 0.3s ease' }} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', marginTop: '4px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10px', color: checks.length ? 'var(--success)' : 'var(--text-muted)' }}>
          {checks.length ? <Check size={10} /> : <X size={10} />}
          <span>8+ Characters</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10px', color: checks.number ? 'var(--success)' : 'var(--text-muted)' }}>
          {checks.number ? <Check size={10} /> : <X size={10} />}
          <span>Has Digit</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10px', color: checks.uppercase ? 'var(--success)' : 'var(--text-muted)' }}>
          {checks.uppercase ? <Check size={10} /> : <X size={10} />}
          <span>Has Uppercase</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10px', color: checks.special ? 'var(--success)' : 'var(--text-muted)' }}>
          {checks.special ? <Check size={10} /> : <X size={10} />}
          <span>Has Special Char</span>
        </div>
      </div>
    </div>
  );
}

// 1. Core Auth Screens
export function AuthScreens() {
  const { signIn, signUp, signInWithGoogle, signInWithPhone, confirmPhoneOtp } = useAuth();
  
  // Modes: 'email-login' | 'email-signup' | 'phone-send' | 'phone-verify'
  const [mode, setMode] = useState<'email-login' | 'email-signup' | 'phone-send' | 'phone-verify'>('email-login');
  
  // Inputs
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  
  const [phoneNum, setPhoneNum] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [confirmationResult, setConfirmationResult] = useState<any>(null);

  // States
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [cryptoLogs, setCryptoLogs] = useState<string[]>([]);
  const [passwordChecks, setPasswordChecks] = useState<PasswordChecks>({
    length: false,
    number: false,
    uppercase: false,
    special: false
  });
  const [usernameStatus, setUsernameStatus] = useState<'idle' | 'checking' | 'available' | 'taken' | 'invalid'>('idle');

  useEffect(() => {
    if (mode !== 'email-signup') return;
    if (!username.trim()) {
      setUsernameStatus('idle');
      return;
    }

    const reg = /^[a-z0-9_-]{3,15}$/;
    if (!reg.test(username)) {
      setUsernameStatus('invalid');
      return;
    }

    setUsernameStatus('checking');

    const delay = setTimeout(async () => {
      try {
        const userSnap = await get(ref(db, `usernames/${username.trim().toLowerCase()}`));
        if (userSnap.exists()) {
          setUsernameStatus('taken');
        } else {
          setUsernameStatus('available');
        }
      } catch (err) {
        setUsernameStatus('idle');
      }
    }, 400);

    return () => clearTimeout(delay);
  }, [username, mode]);

  const addLog = (msg: string) => {
    setCryptoLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] ${msg}`]);
  };

  const handlePasswordChange = (val: string) => {
    setPassword(val);
    setPasswordChecks({
      length: val.length >= 8,
      number: /[0-9]/.test(val),
      uppercase: /[A-Z]/.test(val),
      special: /[^A-Za-z0-9]/.test(val)
    });
  };

  // Google Sign-In
  const handleGoogleSignIn = async () => {
    setError('');
    setLoading(true);
    setCryptoLogs([]);
    try {
      addLog('Opening Google OAuth popup...');
      addLog('Verifying provider credentials...');
      await signInWithGoogle();
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Google Sign-In failed.');
      setLoading(false);
    }
  };

  // Phone: Send Verification SMS code
  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!phoneNum.trim() || !phoneNum.startsWith('+')) {
      setError('Please include international country code (e.g. +11234567890)');
      return;
    }

    setLoading(true);
    setCryptoLogs([]);
    try {
      addLog('Configuring Google ReCAPTCHA verifier...');
      
      let verifier = (window as any).recaptchaVerifier;
      if (!verifier) {
        verifier = new RecaptchaVerifier(auth, 'recaptcha-container', {
          size: 'invisible'
        });
        (window as any).recaptchaVerifier = verifier;
      }
      
      addLog('Requesting SMS OTP transmission from authentication server...');
      const result = await signInWithPhone(phoneNum.trim(), verifier);
      setConfirmationResult(result);
      addLog('Verification code sent successfully!');
      
      await new Promise(resolve => setTimeout(resolve, 800));
      setMode('phone-verify');
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Failed to send verification SMS.');
    } finally {
      setLoading(false);
    }
  };

  // Phone: Confirm Code
  const handleConfirmOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!otpCode.trim() || otpCode.length < 6) {
      setError('Please enter the 6-digit verification code.');
      return;
    }

    setLoading(true);
    setCryptoLogs([]);
    try {
      addLog('Verifying authentication token...');
      addLog('Resolving secure session persistence...');
      await confirmPhoneOtp(confirmationResult, otpCode.trim());
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Invalid or expired OTP verification code.');
      setLoading(false);
    }
  };

  // Email login/signup
  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    setCryptoLogs([]);

    if (mode === 'email-signup') {
      if (!username || !email || !password) {
        setError('Please fill in all fields');
        setLoading(false);
        return;
      }
      const passedCount = Object.values(passwordChecks).filter(Boolean).length;
      if (passedCount < 3) {
        setError('Please select a stronger password satisfying security parameters.');
        setLoading(false);
        return;
      }

      try {
        addLog('Validating username availability...');
        addLog('Generating asymmetric P-256 ECDH keypair...');
        addLog('Deriving 256-bit password decryption key (PBKDF2, 100k iterations)...');
        addLog('Encrypting ECDH private key with AES-GCM-256...');
        addLog('Registering credentials with Firebase Auth...');

        await new Promise(resolve => setTimeout(resolve, 1500));
        await signUp(username.trim().toLowerCase(), email.trim(), password, displayName.trim());
      } catch (err: any) {
        setError(err.message || 'Registration failed.');
        setLoading(false);
      }
    } else {
      if (!email || !password) {
        setError('Please enter email and password');
        setLoading(false);
        return;
      }
      try {
        addLog('Connecting to authentication server...');
        addLog('Retrieving user key headers from database...');
        addLog('Deriving key decryption key (PBKDF2)...');
        addLog('Decrypting ECDH private key client-side...');
        
        await new Promise(resolve => setTimeout(resolve, 1200));
        await signIn(email.trim(), password);
      } catch (err: any) {
        setError(err.message || 'Authentication failed.');
        setLoading(false);
      }
    }
  };

  return (
    <div className="auth-wrapper">
      <div id="recaptcha-container"></div>
      
      <div className="auth-card">
        <div className="auth-header">
          <div className="auth-logo">CopyThat</div>
          <div className="auth-subtitle">
            {mode === 'email-signup' && 'Create a secure zero-knowledge account'}
            {mode === 'email-login' && 'Sign in to access your E2EE messages'}
            {mode === 'phone-send' && 'Secure phone authentication'}
            {mode === 'phone-verify' && 'Enter verification SMS code'}
          </div>
        </div>

        {error && (
          <div style={{
            color: 'var(--danger)',
            fontSize: '13px',
            backgroundColor: 'rgba(239, 68, 68, 0.08)',
            padding: '10px 14px',
            borderRadius: 'var(--radius-sm)',
            borderLeft: '3px solid var(--danger)'
          }}>
            {error}
          </div>
        )}

        {loading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', padding: '10px 0' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px' }}>
              <Shield className="animate-pulse" style={{ color: 'var(--primary)', width: '32px', height: '32px' }} />
              <span style={{ fontSize: '14px', fontWeight: 600 }}>Securing Connection...</span>
            </div>
            
            <div style={{
              backgroundColor: '#0f172a',
              borderRadius: 'var(--radius-md)',
              padding: '16px',
              fontFamily: 'monospace',
              fontSize: '11px',
              color: '#38bdf8',
              height: '140px',
              overflowY: 'auto',
              boxShadow: 'inset 0 2px 4px rgba(0,0,0,0.6)',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px'
            }}>
              {cryptoLogs.map((log, idx) => (
                <div key={idx} style={{ wordBreak: 'break-all' }}>{log}</div>
              ))}
            </div>
          </div>
        ) : (
          <>
            {/* Email Forms */}
            {(mode === 'email-login' || mode === 'email-signup') && (
              <form className="auth-form" onSubmit={handleEmailAuth}>
                {mode === 'email-signup' && (
                  <>
                    <div className="form-group">
                      <label className="form-label">Username</label>
                      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                        <User size={16} style={{ position: 'absolute', left: '14px', color: 'var(--text-muted)' }} />
                        <input
                          type="text"
                          className="form-input"
                          placeholder="e.g. alice"
                          style={{ paddingLeft: '40px' }}
                          value={username}
                          onChange={e => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                        />
                      </div>
                      {usernameStatus === 'checking' && (
                        <span style={{ color: 'var(--primary)', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '4px' }}>
                          <Loader2 size={12} className="animate-spin" />
                          <span>Checking availability...</span>
                        </span>
                      )}
                      {usernameStatus === 'available' && (
                        <span style={{ color: 'var(--success)', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '4px' }}>
                          <Check size={12} />
                          <span>Username is available!</span>
                        </span>
                      )}
                      {usernameStatus === 'taken' && (
                        <span style={{ color: 'var(--danger)', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '4px' }}>
                          <X size={12} />
                          <span>Username is already taken.</span>
                        </span>
                      )}
                      {usernameStatus === 'invalid' && (
                        <span style={{ color: 'var(--danger)', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '4px' }}>
                          <X size={12} />
                          <span>3-15 chars (lowercase, numbers, _ or - only).</span>
                        </span>
                      )}
                    </div>

                    <div className="form-group">
                      <label className="form-label">Display Name</label>
                      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                        <User size={16} style={{ position: 'absolute', left: '14px', color: 'var(--text-muted)' }} />
                        <input
                          type="text"
                          className="form-input"
                          placeholder="e.g. Alice Smith"
                          style={{ paddingLeft: '40px' }}
                          value={displayName}
                          onChange={e => setDisplayName(e.target.value)}
                        />
                      </div>
                    </div>
                  </>
                )}

                <div className="form-group">
                  <label className="form-label">Email</label>
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <Mail size={16} style={{ position: 'absolute', left: '14px', color: 'var(--text-muted)' }} />
                    <input
                      type="email"
                      className="form-input"
                      placeholder="name@domain.com"
                      style={{ paddingLeft: '40px' }}
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">Password</label>
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <Lock size={16} style={{ position: 'absolute', left: '14px', color: 'var(--text-muted)' }} />
                    <input
                      type="password"
                      className="form-input"
                      placeholder="••••••••••••"
                      style={{ paddingLeft: '40px' }}
                      value={password}
                      onChange={e => handlePasswordChange(e.target.value)}
                    />
                  </div>
                  {mode === 'email-signup' && (
                    <PasswordStrengthMeter password={password} checks={passwordChecks} />
                  )}
                </div>

                <button type="submit" className="btn-primary" style={{ marginTop: '10px' }}>
                  <span>{mode === 'email-signup' ? 'Generate Key & Register' : 'Decrypt & Sign In'}</span>
                  <ArrowRight size={16} />
                </button>
              </form>
            )}

            {/* Phone Send Form */}
            {mode === 'phone-send' && (
              <form className="auth-form" onSubmit={handleSendOtp}>
                <div className="form-group">
                  <label className="form-label">Phone Number</label>
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <Phone size={16} style={{ position: 'absolute', left: '14px', color: 'var(--text-muted)' }} />
                    <input
                      type="tel"
                      className="form-input"
                      placeholder="+11234567890"
                      style={{ paddingLeft: '40px' }}
                      value={phoneNum}
                      onChange={e => setPhoneNum(e.target.value)}
                    />
                  </div>
                  <span style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                    Must include international country prefix code.
                  </span>
                </div>

                <button type="submit" className="btn-primary" style={{ marginTop: '10px' }} disabled={!phoneNum.trim()}>
                  <span>Send SMS Code</span>
                  <ArrowRight size={16} />
                </button>
              </form>
            )}

            {/* Phone Verify Form */}
            {mode === 'phone-verify' && (
              <form className="auth-form" onSubmit={handleConfirmOtp}>
                <div className="form-group">
                  <label className="form-label">OTP Verification Code</label>
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <Lock size={16} style={{ position: 'absolute', left: '14px', color: 'var(--text-muted)' }} />
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. 123456"
                      style={{ paddingLeft: '40px' }}
                      value={otpCode}
                      onChange={e => setOtpCode(e.target.value.replace(/[^0-9]/g, ''))}
                      maxLength={6}
                    />
                  </div>
                  <span style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                    Check your phone for a 6-digit verification code.
                  </span>
                </div>

                <button type="submit" className="btn-primary" style={{ marginTop: '10px' }} disabled={otpCode.length < 6}>
                  <span>Confirm OTP & Sign In</span>
                  <ArrowRight size={16} />
                </button>

                <button type="button" className="btn-secondary" onClick={() => setMode('phone-send')}>
                  Back to Phone Entry
                </button>
              </form>
            )}

            {/* Providers Divider */}
            {mode !== 'phone-verify' && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', margin: '8px 0' }}>
                  <div style={{ flexGrow: 1, height: '1px', backgroundColor: 'var(--border-color-solid)' }} />
                  <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>or continue with</span>
                  <div style={{ flexGrow: 1, height: '1px', backgroundColor: 'var(--border-color-solid)' }} />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {/* Google OAuth Button */}
                  <button type="button" className="btn-secondary" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px', width: '100%', padding: '12px' }} onClick={handleGoogleSignIn}>
                    <svg width="18" height="18" viewBox="0 0 18 18">
                      <path fill="#4285F4" d="M17.6 9.2c0-.6-.1-1.2-.2-1.8H9v3.4h4.8c-.2 1.1-.8 2-1.8 2.6v2.2h2.9c1.7-1.6 2.7-4 2.7-7.2z"/>
                      <path fill="#34A853" d="M9 18c2.4 0 4.5-.8 6-2.2l-2.9-2.2c-.8.5-1.8.9-3.1.9-2.4 0-4.4-1.6-5.1-3.8H.9v2.3C2.4 16.1 5.5 18 9 18z"/>
                      <path fill="#FBBC05" d="M3.9 10.7c-.2-.5-.3-1.1-.3-1.7s.1-1.2.3-1.7V5H.9C.3 6.2 0 7.6 0 9s.3 2.8.9 4l3-2.3z"/>
                      <path fill="#EA4335" d="M9 3.6c1.3 0 2.5.5 3.4 1.3l2.6-2.6C13.4 1 11.4 0 9 0 5.5 0 2.4 1.9.9 5L3.9 7.3c.7-2.2 2.7-3.7 5.1-3.7z"/>
                    </svg>
                    <span style={{ fontWeight: 600 }}>Google Sign-In</span>
                  </button>

                  {/* Phone Switcher Button */}
                  {mode !== 'phone-send' ? (
                    <button type="button" className="btn-secondary" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px', width: '100%', padding: '12px' }} onClick={() => { setError(''); setMode('phone-send'); }}>
                      <Phone size={18} />
                      <span style={{ fontWeight: 600 }}>Phone OTP login</span>
                    </button>
                  ) : (
                    <button type="button" className="btn-secondary" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px', width: '100%', padding: '12px' }} onClick={() => { setError(''); setMode('email-login'); }}>
                      <Mail size={18} />
                      <span style={{ fontWeight: 600 }}>Email Sign-In</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </>
        )}

        <div className="auth-footer">
          {mode === 'email-signup' ? (
            <span>
              Already have an account?{' '}
              <span className="auth-link" onClick={() => { setError(''); setMode('email-login'); }}>
                Sign In
              </span>
            </span>
          ) : mode === 'email-login' ? (
            <span>
              New to CopyThat?{' '}
              <span className="auth-link" onClick={() => { setError(''); setMode('email-signup'); }}>
                Create Account
              </span>
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// 2. OAuth Setup Screen (First-time OAuth / Phone registration to set E2EE fields)
export function OAuthSetupScreen() {
  const { setupE2EEProfile, signOutUser } = useAuth();
  
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [passphrase, setPassphrase] = useState('');
  
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [cryptoLogs, setCryptoLogs] = useState<string[]>([]);
  const [passChecks, setPassChecks] = useState<PasswordChecks>({
    length: false,
    number: false,
    uppercase: false,
    special: false
  });
  const [usernameStatus, setUsernameStatus] = useState<'idle' | 'checking' | 'available' | 'taken' | 'invalid'>('idle');

  useEffect(() => {
    if (!username.trim()) {
      setUsernameStatus('idle');
      return;
    }

    const reg = /^[a-z0-9_-]{3,15}$/;
    if (!reg.test(username)) {
      setUsernameStatus('invalid');
      return;
    }

    setUsernameStatus('checking');

    const delay = setTimeout(async () => {
      try {
        const userSnap = await get(ref(db, `usernames/${username.trim().toLowerCase()}`));
        if (userSnap.exists()) {
          setUsernameStatus('taken');
        } else {
          setUsernameStatus('available');
        }
      } catch (err) {
        setUsernameStatus('idle');
      }
    }, 400);

    return () => clearTimeout(delay);
  }, [username]);

  const addLog = (msg: string) => {
    setCryptoLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] ${msg}`]);
  };

  const handlePasswordChange = (val: string) => {
    setPassphrase(val);
    setPassChecks({
      length: val.length >= 8,
      number: /[0-9]/.test(val),
      uppercase: /[A-Z]/.test(val),
      special: /[^A-Za-z0-9]/.test(val)
    });
  };

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!username.trim() || !passphrase.trim()) {
      setError('Please choose a username and secure chat PIN/passphrase.');
      return;
    }

    const passedCount = Object.values(passChecks).filter(Boolean).length;
    if (passedCount < 3) {
      setError('Please choose a stronger PIN/passphrase to secure your keys.');
      return;
    }

    setLoading(true);
    setCryptoLogs([]);

    try {
      addLog('Verifying username reservation status...');
      addLog('Generating secure local E2EE asymmetric key pair (P-256 ECDH)...');
      addLog('Deriving key encryption key (PBKDF2, 100,000 iterations)...');
      addLog('Encrypting E2EE private key with AES-GCM-256...');
      addLog('Uploading public parameters to Firestore...');

      await new Promise(resolve => setTimeout(resolve, 1800));
      await setupE2EEProfile(username.trim().toLowerCase(), passphrase, displayName.trim());
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Profile E2EE initialization failed.');
      setLoading(false);
    }
  };

  return (
    <div className="auth-wrapper">
      <div className="auth-card">
        <div className="auth-header">
          <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '48px', height: '48px', borderRadius: 'var(--radius-full)', backgroundColor: 'var(--primary-glow)', color: 'var(--primary)', marginBottom: '12px' }}>
            <Shield size={24} />
          </div>
          <div className="auth-logo" style={{ fontSize: '24px' }}>E2EE Chat Setup</div>
          <div className="auth-subtitle">
            Configure your zero-knowledge profile. Your chat passphrase is never sent to the server.
          </div>
        </div>

        {error && (
          <div style={{
            color: 'var(--danger)',
            fontSize: '13px',
            backgroundColor: 'rgba(239, 68, 68, 0.08)',
            padding: '10px 14px',
            borderRadius: 'var(--radius-sm)',
            borderLeft: '3px solid var(--danger)'
          }}>
            {error}
          </div>
        )}

        {loading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', padding: '10px 0' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px' }}>
              <Loader2 className="animate-spin" style={{ color: 'var(--primary)', width: '28px', height: '28px' }} />
              <span style={{ fontSize: '14px', fontWeight: 600 }}>Encrypting & Initializing...</span>
            </div>
            
            <div style={{
              backgroundColor: '#0f172a',
              borderRadius: 'var(--radius-md)',
              padding: '16px',
              fontFamily: 'monospace',
              fontSize: '11px',
              color: '#38bdf8',
              height: '140px',
              overflowY: 'auto',
              boxShadow: 'inset 0 2px 4px rgba(0,0,0,0.6)',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px'
            }}>
              {cryptoLogs.map((log, idx) => (
                <div key={idx} style={{ wordBreak: 'break-all' }}>{log}</div>
              ))}
            </div>
          </div>
        ) : (
          <form className="auth-form" onSubmit={handleSetup}>
            <div className="form-group">
              <label className="form-label">Username</label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <User size={16} style={{ position: 'absolute', left: '14px', color: 'var(--text-muted)' }} />
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. charlie"
                  style={{ paddingLeft: '40px' }}
                  value={username}
                  onChange={e => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                />
              </div>
              {usernameStatus === 'checking' && (
                <span style={{ color: 'var(--primary)', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '4px' }}>
                  <Loader2 size={12} className="animate-spin" />
                  <span>Checking availability...</span>
                </span>
              )}
              {usernameStatus === 'available' && (
                <span style={{ color: 'var(--success)', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '4px' }}>
                  <Check size={12} />
                  <span>Username is available!</span>
                </span>
              )}
              {usernameStatus === 'taken' && (
                <span style={{ color: 'var(--danger)', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '4px' }}>
                  <X size={12} />
                  <span>Username is already taken.</span>
                </span>
              )}
              {usernameStatus === 'invalid' && (
                <span style={{ color: 'var(--danger)', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '4px' }}>
                  <X size={12} />
                  <span>3-15 chars (lowercase, numbers, _ or - only).</span>
                </span>
              )}
            </div>

            <div className="form-group">
              <label className="form-label">Display Name (Optional)</label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <User size={16} style={{ position: 'absolute', left: '14px', color: 'var(--text-muted)' }} />
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. Charlie Brown"
                  style={{ paddingLeft: '40px' }}
                  value={displayName}
                  onChange={e => setDisplayName(e.target.value)}
                />
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">Chat Password / PIN</label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <Lock size={16} style={{ position: 'absolute', left: '14px', color: 'var(--text-muted)' }} />
                <input
                  type="password"
                  className="form-input"
                  placeholder="••••••••••••"
                  style={{ paddingLeft: '40px' }}
                  value={passphrase}
                  onChange={e => handlePasswordChange(e.target.value)}
                />
              </div>
              <PasswordStrengthMeter password={passphrase} checks={passChecks} />
            </div>

            <button type="submit" className="btn-primary" style={{ marginTop: '10px' }}>
              <span>Initialize E2EE Keys</span>
              <ArrowRight size={16} />
            </button>

            <button type="button" className="btn-secondary" onClick={signOutUser}>
              Cancel & Sign Out
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
