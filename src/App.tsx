import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth, type UserProfile } from './context/AuthContext';
import { AuthScreens, OAuthSetupScreen } from './components/AuthScreens';
import { Sidebar } from './components/Sidebar';
import { ChatWindow } from './components/ChatWindow';
import { StatusViewer, type DecryptedStatus } from './components/StatusViewer';
import { CallManager } from './components/CallManager';
import { Shield, Lock, Unlock, Loader2, X } from 'lucide-react';
import { messaging, db } from './firebase';
import { getToken } from 'firebase/messaging';
import { ref, update } from 'firebase/database';

function Dashboard() {
  const { isLocked, unlockChats, userProfile } = useAuth();
  const [activeChat, setActiveChat] = useState<{
    id: string;
    partner: UserProfile;
    sharedKey: CryptoKey;
  } | null>(null);

  // FCM Token Request
  useEffect(() => {
    if (!userProfile || !messaging) return;

    const registerFCM = async () => {
      try {
        const permission = await Notification.requestPermission();
        if (permission === 'granted') {
          const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY || '';
          const token = await getToken(messaging!, vapidKey ? { vapidKey } : undefined);
          if (token) {
            await update(ref(db, `users/${userProfile.uid}`), {
              fcmToken: token
            });
            console.log('FCM Token registered:', token);
          }
        }
      } catch (err) {
        console.warn('Failed to register FCM token:', err);
      }
    };

    registerFCM();
  }, [userProfile]);

  // Status Viewing
  const [viewingStatus, setViewingStatus] = useState<DecryptedStatus[] | null>(null);

  // Unlock state
  const [unlockPassword, setUnlockPassword] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockoutTimeLeft, setLockoutTimeLeft] = useState(0);

  // Monitor brute-force lockout status
  useEffect(() => {
    const checkLockout = () => {
      const lockoutUntil = localStorage.getItem('copythat_lockout_until');
      if (lockoutUntil) {
        const remaining = Math.ceil((parseInt(lockoutUntil, 10) - Date.now()) / 1000);
        if (remaining > 0) {
          setLockoutTimeLeft(remaining);
        } else {
          localStorage.removeItem('copythat_lockout_until');
          setLockoutTimeLeft(0);
          setFailedAttempts(0);
        }
      }
    };

    checkLockout();
    const interval = setInterval(checkLockout, 1000);
    return () => clearInterval(interval);
  }, []);

  // Toast notification state
  const [toast, setToast] = useState<{
    chatId: string;
    displayName: string;
    avatarUrl?: string;
    message: string;
  } | null>(null);

  // Listen for foreground notification custom event
  useEffect(() => {
    const handleNotification = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      setToast(detail);
    };

    window.addEventListener('copythat_notification', handleNotification);
    return () => window.removeEventListener('copythat_notification', handleNotification);
  }, []);

  // Auto dismiss toast after 4s
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => {
      setToast(null);
    }, 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockPassword.trim() || lockoutTimeLeft > 0) return;
    setUnlocking(true);
    setUnlockError('');

    try {
      const success = await unlockChats(unlockPassword);
      if (!success) {
        const nextAttempts = failedAttempts + 1;
        setFailedAttempts(nextAttempts);
        if (nextAttempts >= 5) {
          const lockoutEnd = Date.now() + 30000;
          localStorage.setItem('copythat_lockout_until', lockoutEnd.toString());
          setLockoutTimeLeft(30);
          setUnlockError('Too many failed attempts. Access locked for 30 seconds.');
        } else {
          setUnlockError(`Incorrect password. Key decryption failed. Attempt ${nextAttempts}/5.`);
        }
      } else {
        setFailedAttempts(0);
      }
    } catch (err) {
      setUnlockError('Key decryption error.');
    } finally {
      setUnlocking(false);
    }
  };

  // If the browser session private key is locked
  if (isLocked) {
    return (
      <div className="auth-wrapper">
        <form className="auth-card" onSubmit={handleUnlock}>
          <div className="auth-header">
            <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '56px', height: '56px', borderRadius: 'var(--radius-full)', backgroundColor: 'var(--primary-glow)', color: 'var(--primary)', marginBottom: '16px' }}>
              <Lock size={28} />
            </div>
            <div className="auth-logo">Unlock Chats</div>
            <div className="auth-subtitle">
              Enter your password to decrypt your E2EE private key. Your key is processed entirely locally.
            </div>
          </div>

          {lockoutTimeLeft > 0 ? (
            <div style={{
              color: 'var(--danger)',
              fontSize: '13px',
              backgroundColor: 'rgba(239, 68, 68, 0.08)',
              padding: '10px 14px',
              borderRadius: 'var(--radius-sm)',
              borderLeft: '3px solid var(--danger)',
              fontWeight: 500
            }}>
              Too many failed attempts. Access locked. Try again in {lockoutTimeLeft} seconds.
            </div>
          ) : (
            unlockError && (
              <div style={{
                color: 'var(--danger)',
                fontSize: '13px',
                backgroundColor: 'rgba(239, 68, 68, 0.08)',
                padding: '10px 14px',
                borderRadius: 'var(--radius-sm)',
                borderLeft: '3px solid var(--danger)'
              }}>
                {unlockError}
              </div>
            )
          )}

          <div className="form-group">
            <label className="form-label">Password</label>
            <input
              type="password"
              className="form-input"
              placeholder="Enter password..."
              value={unlockPassword}
              onChange={e => setUnlockPassword(e.target.value)}
              disabled={unlocking || lockoutTimeLeft > 0}
            />
          </div>

          <button type="submit" className="btn-primary" disabled={unlocking || !unlockPassword.trim() || lockoutTimeLeft > 0}>
            {unlocking ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                <span>Decrypting key...</span>
              </>
            ) : (
              <>
                <Unlock size={16} />
                <span>Unlock Chats</span>
              </>
            )}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="app-layout">
      {/* Sidebar - hidden on mobile when chat is active */}
      <div className={`dashboard-sidebar ${activeChat ? 'hidden' : ''}`}>
        <Sidebar 
          activeChatId={activeChat?.id || null} 
          onSelectChat={(id, partner, sharedKey) => setActiveChat({ id, partner, sharedKey })}
          onOpenStatus={(group) => setViewingStatus(group)}
        />
      </div>

      {/* Main Chat Pane */}
      {activeChat ? (
        <ChatWindow 
          chatId={activeChat.id} 
          partner={activeChat.partner} 
          sharedKey={activeChat.sharedKey}
          onBack={() => setActiveChat(null)}
        />
      ) : (
        <div className="dashboard-main empty-chat-state">
          <div className="empty-chat-icon">
            <Shield size={36} />
          </div>
          <h2 className="empty-chat-title">CopyThat Secure Chat</h2>
          <p className="empty-chat-description">
            Your conversations are protected using end-to-end P-256 ECDH & AES-256-GCM encryption.
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--success)', fontSize: '13px', marginTop: '16px', fontWeight: 600 }}>
            <Lock size={14} />
            <span>Zero-Knowledge Architecture</span>
          </div>
        </div>
      )}

      {/* Disappearing Status viewer overlay */}
      {viewingStatus && (
        <StatusViewer 
          statuses={viewingStatus} 
          onClose={() => setViewingStatus(null)} 
        />
      )}

      {/* Toast Notification */}
      {toast && (
        <div 
          className="toast-notification" 
          onClick={() => {
            const url = new URL(window.location.href);
            url.searchParams.set('chatId', toast.chatId);
            window.history.replaceState({}, document.title, url.toString());
            window.dispatchEvent(new Event('copythat_deeplink_click'));
            setToast(null);
          }}
        >
          <div className="toast-avatar">
            {toast.avatarUrl ? (
              toast.avatarUrl.startsWith('data:image/svg+xml') ? (
                (() => {
                  try {
                    let svgMarkup = '';
                    if (toast.avatarUrl.includes(';base64,')) {
                      const base64Part = toast.avatarUrl.substring(toast.avatarUrl.indexOf(';base64,') + 8);
                      svgMarkup = decodeURIComponent(escape(atob(base64Part)));
                    } else {
                      let raw = toast.avatarUrl;
                      if (raw.includes(',')) {
                        raw = raw.substring(raw.indexOf(',') + 1);
                      }
                      svgMarkup = decodeURIComponent(raw);
                    }
                    svgMarkup = svgMarkup.replace(/%23/g, '#');
                    return <div dangerouslySetInnerHTML={{ __html: svgMarkup }} style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }} />;
                  } catch (e) {
                    console.warn("Failed to decode toast avatar SVG inline:", e);
                    return <img src={toast.avatarUrl} alt={toast.displayName} style={{ width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover' }} />;
                  }
                })()
              ) : (
                <img src={toast.avatarUrl} alt={toast.displayName} />
              )
            ) : (
              <Shield size={20} />
            )}
          </div>
          <div className="toast-content">
            <div className="toast-title">{toast.displayName}</div>
            <div className="toast-message">{toast.message}</div>
          </div>
          <button 
            className="toast-close" 
            onClick={(e) => {
              e.stopPropagation();
              setToast(null);
            }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Global Call Manager for incoming/outgoing calls */}
      <CallManager userProfile={userProfile} />
    </div>
  );
}

function SplashScreen({ fade }: { fade: boolean }) {
  return (
    <div className={`splash-container ${fade ? 'fade-out' : ''}`}>
      <div className="splash-logo-wrapper">
        <div className="splash-icon-glow">
          <Shield size={48} strokeWidth={2} />
        </div>
        <div className="splash-title">CopyThat</div>
      </div>
      <div className="splash-loader-wrapper">
        <div className="splash-loading-bar" />
        <div className="splash-status">Zero-Knowledge Context Active</div>
      </div>
    </div>
  );
}

function MainApp() {
  const { firebaseUser, loading, needsProfileSetup } = useAuth();
  const [showSplash, setShowSplash] = useState(true);
  const [fadeSplash, setFadeSplash] = useState(false);

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/firebase-messaging-sw.js')
        .then((reg) => {
          console.log('FCM Service Worker registered:', reg.scope);
        })
        .catch((err) => {
          console.error('FCM Service Worker registration failed:', err);
        });
    }
  }, []);

  React.useEffect(() => {
    if (!loading) {
      const timer = setTimeout(() => {
        setFadeSplash(true);
        const exitTimer = setTimeout(() => {
          setShowSplash(false);
        }, 600);
        return () => clearTimeout(exitTimer);
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [loading]);

  const renderContent = () => {
    if (firebaseUser) {
      if (needsProfileSetup) {
        return <OAuthSetupScreen />;
      }
      return <Dashboard />;
    }
    return <AuthScreens />;
  };

  return (
    <>
      {showSplash && <SplashScreen fade={fadeSplash} />}
      {!loading && renderContent()}
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <MainApp />
    </AuthProvider>
  );
}
