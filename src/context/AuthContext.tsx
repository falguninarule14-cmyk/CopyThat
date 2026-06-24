import { createContext, useContext, useState, useEffect, useRef, type ReactNode } from 'react';
import { 
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithPhoneNumber
} from 'firebase/auth';
import type { User as FirebaseUser } from 'firebase/auth';
import { 
  ref, 
  set, 
  get, 
  update, 
  remove, 
  onValue, 
  push, 
  onDisconnect, 
  serverTimestamp, 
  runTransaction 
} from 'firebase/database';
import { auth, db } from '../firebase';
import {
  generateE2EEKeyPair,
  exportPublicKey,
  encryptPrivateKey,
  decryptPrivateKey,
  derivePasswordKey,
  arrayBufferToBase64,
  base64ToArrayBuffer
} from '../crypto';

// Type definitions for User Document in Realtime Database
export interface UserProfile {
  uid: string;
  username: string;
  displayName: string;
  publicKey: string;
  onlineStatus: 'online' | 'offline';
  lastSeen: any;
  createdAt: any;
  avatarUrl?: string;
  encryptedPrivateKey?: {
    ciphertext: string;
    iv: string;
    salt: string;
  };
  bio?: string;
  blockedUsers?: string[];
  lastSeenPrivacy?: 'everyone' | 'contacts' | 'nobody';
  profilePhotoPrivacy?: 'everyone' | 'contacts' | 'nobody';
  bioPrivacy?: 'everyone' | 'contacts' | 'nobody';
}

interface AuthContextType {
  firebaseUser: FirebaseUser | null;
  userProfile: UserProfile | null;
  decryptedPrivateKey: CryptoKey | null;
  loading: boolean;
  isLocked: boolean;
  needsProfileSetup: boolean;
  signUp: (username: string, email: string, password: string, displayName?: string) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signInWithPhone: (phoneNumber: string, appVerifier: any) => Promise<any>;
  confirmPhoneOtp: (confirmationResult: any, code: string) => Promise<void>;
  setupE2EEProfile: (username: string, passwordPin: string, displayName?: string) => Promise<void>;
  signOutUser: () => Promise<void>;
  unlockChats: (password: string) => Promise<boolean>;
  updateProfileDetails: (displayName: string, avatarUrl: string) => Promise<void>;
  updateProfileFull: (updates: {
    displayName?: string;
    avatarUrl?: string;
    bio?: string;
    lastSeenPrivacy?: 'everyone' | 'contacts' | 'nobody';
    profilePhotoPrivacy?: 'everyone' | 'contacts' | 'nobody';
    bioPrivacy?: 'everyone' | 'contacts' | 'nobody';
    newUsername?: string;
  }) => Promise<void>;
  toggleBlockUser: (targetUid: string, block: boolean) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

// Log user activities to /activity_logs in RTDB in real time
export async function logUserActivity(userId: string, username: string, activityType: string, details?: any) {
  try {
    const logRef = push(ref(db, 'activity_logs'));
    await set(logRef, {
      userId,
      username,
      activityType,
      details: details || null,
      timestamp: serverTimestamp()
    });
  } catch (err) {
    console.error("Failed to log activity:", err);
  }
}

// Retrieve or create the transient session encryption key (AES-GCM-256) stored in window.name
async function getTransientSessionKey(): Promise<CryptoKey> {
  const keyName = 'copythat_session_entropy';
  let rawKeyB64 = '';
  
  try {
    if (window.name && window.name.includes(keyName)) {
      const parts = window.name.split('|');
      const found = parts.find(p => p.startsWith(keyName + '='));
      if (found) {
        rawKeyB64 = found.split('=')[1];
      }
    }
  } catch (e) {
    console.warn("Failed to read window.name entropy:", e);
  }
  
  if (rawKeyB64) {
    try {
      const buffer = base64ToArrayBuffer(rawKeyB64);
      return await window.crypto.subtle.importKey(
        'raw',
        buffer,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
    } catch (e) {
      console.error("Failed to import transient key from window.name, generating new:", e);
    }
  }
  
  const newKey = await window.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  const exported = await window.crypto.subtle.exportKey('raw', newKey);
  const exportedB64 = arrayBufferToBase64(exported);
  
  try {
    const keyVal = `${keyName}=${exportedB64}`;
    if (window.name) {
      const parts = window.name.split('|').filter(p => !p.startsWith(keyName + '='));
      parts.push(keyVal);
      window.name = parts.join('|');
    } else {
      window.name = keyVal;
    }
  } catch (e) {
    console.warn("Failed to write window.name entropy:", e);
  }
  
  return newKey;
}

// Encrypt the ECDH Private Key before storing it in sessionStorage
async function cachePrivateKeySecurely(uid: string, privKey: CryptoKey) {
  try {
    const sessionKey = await getTransientSessionKey();
    const jwk = await window.crypto.subtle.exportKey('jwk', privKey);
    const encoder = new TextEncoder();
    const jwkBuffer = encoder.encode(JSON.stringify(jwk));
    
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const ciphertextBuffer = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      sessionKey,
      jwkBuffer
    );
    
    const payload = {
      ciphertext: arrayBufferToBase64(ciphertextBuffer),
      iv: arrayBufferToBase64(iv.buffer)
    };
    
    sessionStorage.setItem(`copythat_privkey_enc_${uid}`, JSON.stringify(payload));
    sessionStorage.removeItem(`copythat_privkey_${uid}`);
  } catch (err) {
    console.error("Failed to secure private key cache:", err);
  }
}

// Retrieve and decrypt the ECDH Private Key from sessionStorage
async function retrievePrivateKeySecurely(uid: string): Promise<CryptoKey | null> {
  try {
    const encPayloadStr = sessionStorage.getItem(`copythat_privkey_enc_${uid}`);
    if (!encPayloadStr) {
      const legacyJwkStr = sessionStorage.getItem(`copythat_privkey_${uid}`);
      if (legacyJwkStr) {
        const jwk = JSON.parse(legacyJwkStr);
        return await window.crypto.subtle.importKey(
          'jwk',
          jwk,
          { name: 'ECDH', namedCurve: 'P-256' },
          true,
          ['deriveKey', 'deriveBits']
        );
      }
      return null;
    }
    
    const { ciphertext, iv } = JSON.parse(encPayloadStr);
    const sessionKey = await getTransientSessionKey();
    
    const decryptedBuffer = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(base64ToArrayBuffer(iv)) },
      sessionKey,
      base64ToArrayBuffer(ciphertext)
    );
    
    const decoder = new TextDecoder();
    const jwk = JSON.parse(decoder.decode(decryptedBuffer));
    
    return await window.crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveKey', 'deriveBits']
    );
  } catch (err) {
    console.error("Failed to decrypt secure private key cache:", err);
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const sessionListenerUnsubscribeRef = useRef<(() => void) | null>(null);

  // Register session tracking and active listener
  const trackSession = async (uid: string) => {
    try {
      let sessionId = sessionStorage.getItem('copythat_session_id');
      if (!sessionId) {
        const randomValues = window.crypto.getRandomValues(new Uint8Array(16));
        sessionId = arrayBufferToBase64(randomValues.buffer)
          .replace(/[^a-zA-Z0-9]/g, '');
        sessionStorage.setItem('copythat_session_id', sessionId);
      }
      
      const sessionRef = ref(db, `sessions/${uid}/${sessionId}`);
      
      await set(sessionRef, {
        sessionId,
        userAgent: navigator.userAgent,
        lastActive: serverTimestamp(),
        createdAt: serverTimestamp()
      });
      
      if (sessionListenerUnsubscribeRef.current) {
        sessionListenerUnsubscribeRef.current();
      }
      
      const unsubscribe = onValue(sessionRef, (snapshot) => {
        if (!snapshot.exists()) {
          console.warn("Active session revoked remotely.");
          alert("Your session has been terminated by another device.");
          signOutUser();
        }
      });
      
      sessionListenerUnsubscribeRef.current = unsubscribe;
    } catch (err) {
      console.error("Failed to register session tracking:", err);
    }
  };
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [decryptedPrivateKey, setDecryptedPrivateKey] = useState<CryptoKey | null>(null);
  const [loading, setLoading] = useState(true);
  const [isLocked, setIsLocked] = useState(false);
  const [needsProfileSetup, setNeedsProfileSetup] = useState(false);

  // Set user presence using RTDB native presence info/connected
  useEffect(() => {
    if (!firebaseUser || !userProfile) return;

    const connectedRef = ref(db, '.info/connected');
    const myPresenceRef = ref(db, 'users/' + firebaseUser.uid + '/onlineStatus');
    const myLastSeenRef = ref(db, 'users/' + firebaseUser.uid + '/lastSeen');

    const unsubscribe = onValue(connectedRef, (snap) => {
      if (snap.val() === true) {
        // Setup server-side onDisconnect trigger
        onDisconnect(myPresenceRef).set('offline');
        onDisconnect(myLastSeenRef).set(serverTimestamp());

        // Set user online
        set(myPresenceRef, 'online');
        set(myLastSeenRef, serverTimestamp());
      }
    });

    return () => {
      unsubscribe();
      // On unmount/logout, mark offline instantly
      set(myPresenceRef, 'offline');
      set(myLastSeenRef, serverTimestamp());
    };
  }, [firebaseUser, userProfile]);

  // Listen to Firebase Auth state changes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fUser) => {
      setLoading(true);
      if (fUser) {
        setFirebaseUser(fUser);
        
        // Fetch RTDB profile
        const userRef = ref(db, 'users/' + fUser.uid);
        const userSnap = await get(userRef);
        if (userSnap.exists()) {
          const profile = userSnap.val() as UserProfile;
          setUserProfile(profile);
          setNeedsProfileSetup(false);

          // Track active session
          trackSession(fUser.uid);

          // Log presence
          logUserActivity(fUser.uid, profile.username, 'user_presence_online');

          // Try to recover private key from secure sessionStorage
          const privKey = await retrievePrivateKeySecurely(fUser.uid);
          if (privKey) {
            setDecryptedPrivateKey(privKey);
            setIsLocked(false);
          } else {
            setIsLocked(true);
          }
        } else {
          setNeedsProfileSetup(true);
        }
      } else {
        setFirebaseUser(null);
        setUserProfile(null);
        setDecryptedPrivateKey(null);
        setIsLocked(false);
        setNeedsProfileSetup(false);
        
        // Unsubscribe active session listener
        if (sessionListenerUnsubscribeRef.current) {
          sessionListenerUnsubscribeRef.current();
          sessionListenerUnsubscribeRef.current = null;
        }
        
        sessionStorage.clear();
      }
      setLoading(false);
    });

    return () => {
      unsubscribe();
      if (sessionListenerUnsubscribeRef.current) {
        sessionListenerUnsubscribeRef.current();
        sessionListenerUnsubscribeRef.current = null;
      }
    };
  }, []);

  // Unlock chats by deriving key and decrypting private key
  const unlockChats = async (password: string): Promise<boolean> => {
    if (!userProfile || !firebaseUser) return false;

    try {
      // Fetch private key ciphertext from the isolated secrets collection in RTDB
      const secretSnap = await get(ref(db, 'secrets/' + firebaseUser.uid));
      if (!secretSnap.exists()) return false;
      const secretData = secretSnap.val();
      const encryptedPrivateKey = secretData.encryptedPrivateKey;

      const saltBuffer = base64ToArrayBuffer(encryptedPrivateKey.salt);
      const salt = new Uint8Array(saltBuffer);
      const passwordKey = await derivePasswordKey(password, salt);

      const privKey = await decryptPrivateKey(
        {
          ciphertext: encryptedPrivateKey.ciphertext,
          iv: encryptedPrivateKey.iv
        },
        passwordKey
      );

      // Successfully decrypted!
      setDecryptedPrivateKey(privKey);
      setIsLocked(false);

      // Cache secure encrypted private key in sessionStorage
      await cachePrivateKeySecurely(firebaseUser.uid, privKey);

      // Log Unlock Success
      logUserActivity(firebaseUser.uid, userProfile.username, 'chat_unlock_success');

      return true;
    } catch (e) {
      console.error("Failed to unlock chats - invalid password", e);
      // Log Unlock Failure
      logUserActivity(firebaseUser.uid, userProfile.username, 'chat_unlock_failed');
      return false;
    }
  };

  // Sign In using Google OAuth
  const signInWithGoogle = async () => {
    setLoading(true);
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
      // Activity logging is handled in onAuthStateChanged if profile exists, or in setupE2EEProfile
    } catch (err) {
      console.error("Google Sign-In failed:", err);
      throw err;
    } finally {
      setLoading(false);
    }
  };

  // Sign In using Phone SMS OTP
  const signInWithPhone = async (phoneNumber: string, appVerifier: any) => {
    setLoading(true);
    try {
      return await signInWithPhoneNumber(auth, phoneNumber, appVerifier);
    } catch (err) {
      console.error("Phone Sign-In failed:", err);
      throw err;
    } finally {
      setLoading(false);
    }
  };

  // Confirm Phone SMS OTP code
  const confirmPhoneOtp = async (confirmationResult: any, code: string) => {
    setLoading(true);
    try {
      await confirmationResult.confirm(code);
    } catch (err) {
      console.error("OTP confirmation failed:", err);
      throw err;
    } finally {
      setLoading(false);
    }
  };

  // Setup E2EE Profile for new Google/Phone users (first-time login setup)
  const setupE2EEProfile = async (username: string, passwordPin: string, displayName?: string) => {
    if (!firebaseUser) throw new Error("No authenticated Firebase session.");
    setLoading(true);
    const cleanUsername = username.toLowerCase().trim();

    try {
      // Username reservation transaction in RTDB
      const usernameRef = ref(db, 'usernames/' + cleanUsername);
      const result = await runTransaction(usernameRef, (currentData) => {
        if (currentData !== null) {
          return; // Abort: username already taken
        }
        return { userId: firebaseUser.uid };
      });

      if (!result.committed) {
        throw new Error('Username is already taken');
      }

      // Generate asymmetric keys client-side
      const keyPair = await generateE2EEKeyPair();
      const pubKeyJwk = await exportPublicKey(keyPair.publicKey);

      // Derive password-based symmetric key
      const salt = window.crypto.getRandomValues(new Uint8Array(16));
      const pwdKey = await derivePasswordKey(passwordPin, salt);

      // Encrypt the private key using password key
      const encPrivKey = await encryptPrivateKey(keyPair.privateKey, pwdKey);

      // Create user profile in RTDB
      const profile: UserProfile = {
        uid: firebaseUser.uid,
        username: cleanUsername,
        displayName: displayName || firebaseUser.displayName || username,
        publicKey: pubKeyJwk,
        onlineStatus: 'online',
        lastSeen: serverTimestamp(),
        createdAt: serverTimestamp(),
        avatarUrl: (() => {
          const initials = cleanUsername.substring(0, 2).toUpperCase();
          const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><rect width="100" height="100" fill="#3b82f6" opacity="0.1"/><text x="50" y="55" font-family="'Inter', sans-serif" font-weight="bold" font-size="36" fill="#3b82f6" text-anchor="middle">${initials}</text></svg>`;
          return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
        })(),
        bio: "",
        blockedUsers: [],
        lastSeenPrivacy: "everyone",
        profilePhotoPrivacy: "everyone",
        bioPrivacy: "everyone"
      };

      await set(ref(db, 'users/' + firebaseUser.uid), profile);

      // Save encrypted E2EE private key in isolated secrets in RTDB
      await set(ref(db, 'secrets/' + firebaseUser.uid), {
        encryptedPrivateKey: {
          ciphertext: encPrivKey.ciphertext,
          iv: encPrivKey.iv,
          salt: arrayBufferToBase64(salt.buffer)
        }
      });

      setUserProfile(profile);
      setDecryptedPrivateKey(keyPair.privateKey);
      setIsLocked(false);
      setNeedsProfileSetup(false);

      // Track active device session
      await trackSession(firebaseUser.uid);

      // Secure local caching
      await cachePrivateKeySecurely(firebaseUser.uid, keyPair.privateKey);

      // Log setup E2EE Profile activity
      await logUserActivity(firebaseUser.uid, cleanUsername, 'user_e2ee_profile_created');

    } catch (err) {
      console.error("E2EE profile initialization failed:", err);
      throw err;
    } finally {
      setLoading(false);
    }
  };

  // Sign Up a new user with E2EE credentials
  const signUp = async (username: string, email: string, password: string, displayName?: string) => {
    setLoading(true);
    const cleanUsername = username.toLowerCase().trim();

    try {
      // Reserve username temporarily in transaction
      const usernameRef = ref(db, 'usernames/' + cleanUsername);
      const result = await runTransaction(usernameRef, (currentData) => {
        if (currentData !== null) {
          return; // Abort
        }
        return { userId: 'pending' };
      });

      if (!result.committed) {
        throw new Error('Username is already taken');
      }

      // Generate asymmetric keys client-side
      const keyPair = await generateE2EEKeyPair();
      const pubKeyJwk = await exportPublicKey(keyPair.publicKey);

      // Derive password-based symmetric key
      const salt = window.crypto.getRandomValues(new Uint8Array(16));
      const pwdKey = await derivePasswordKey(password, salt);

      // Encrypt the private key using password key
      const encPrivKey = await encryptPrivateKey(keyPair.privateKey, pwdKey);

      // Create Firebase Auth credentials
      const userCred = await createUserWithEmailAndPassword(auth, email, password);
      const uid = userCred.user.uid;

      // Finalize username reservation with actual uid
      await set(usernameRef, { userId: uid });

      // Create user profile in RTDB
      const profile: UserProfile = {
        uid,
        username: cleanUsername,
        displayName: displayName || username,
        publicKey: pubKeyJwk,
        onlineStatus: 'online',
        lastSeen: serverTimestamp(),
        createdAt: serverTimestamp(),
        avatarUrl: (() => {
          const initials = cleanUsername.substring(0, 2).toUpperCase();
          const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><rect width="100" height="100" fill="#3b82f6" opacity="0.1"/><text x="50" y="55" font-family="'Inter', sans-serif" font-weight="bold" font-size="36" fill="#3b82f6" text-anchor="middle">${initials}</text></svg>`;
          return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
        })(),
        bio: "",
        blockedUsers: [],
        lastSeenPrivacy: "everyone",
        profilePhotoPrivacy: "everyone",
        bioPrivacy: "everyone"
      };

      await set(ref(db, 'users/' + uid), profile);

      // Save encrypted E2EE private key in secrets RTDB
      await set(ref(db, 'secrets/' + uid), {
        encryptedPrivateKey: {
          ciphertext: encPrivKey.ciphertext,
          iv: encPrivKey.iv,
          salt: arrayBufferToBase64(salt.buffer)
        }
      });

      // Set in state and secure session storage
      setFirebaseUser(userCred.user);
      setUserProfile(profile);
      setDecryptedPrivateKey(keyPair.privateKey);
      setIsLocked(false);

      // Track active device session
      await trackSession(uid);

      // Secure local caching
      await cachePrivateKeySecurely(uid, keyPair.privateKey);

      // Log User Sign-up
      await logUserActivity(uid, cleanUsername, 'user_signup');
      
    } catch (err: any) {
      // Rollback usernames reservation on failure
      try {
        const usernameRef = ref(db, 'usernames/' + cleanUsername);
        const snap = await get(usernameRef);
        if (snap.exists() && (snap.val().userId === 'pending' || snap.val().userId === '')) {
          await remove(usernameRef);
        }
      } catch (e) {
        console.warn("Failed to rollback username reservation:", e);
      }
      console.error("Sign up failed:", err);
      throw err;
    } finally {
      setLoading(false);
    }
  };

  // Sign In existing user
  const signIn = async (email: string, password: string) => {
    setLoading(true);
    try {
      // Authenticate with Firebase Auth
      const userCred = await signInWithEmailAndPassword(auth, email, password);
      const uid = userCred.user.uid;

      // Fetch RTDB profile
      const userSnap = await get(ref(db, 'users/' + uid));
      if (!userSnap.exists()) {
        throw new Error("User profile not found in database.");
      }
      const profile = userSnap.val() as UserProfile;
      setUserProfile(profile);

      // Fetch E2EE private key from isolated secrets
      const secretSnap = await get(ref(db, 'secrets/' + uid));
      if (!secretSnap.exists()) {
        throw new Error("E2EE credentials not found. Please contact support.");
      }
      const secretData = secretSnap.val();
      const encryptedPrivateKey = secretData.encryptedPrivateKey;

      // Derive password key and decrypt private key
      const saltBuffer = base64ToArrayBuffer(encryptedPrivateKey.salt);
      const salt = new Uint8Array(saltBuffer);
      const passwordKey = await derivePasswordKey(password, salt);

      const privKey = await decryptPrivateKey(
        {
          ciphertext: encryptedPrivateKey.ciphertext,
          iv: encryptedPrivateKey.iv
        },
        passwordKey
      );

      // Store in memory
      setDecryptedPrivateKey(privKey);
      setFirebaseUser(userCred.user);
      setIsLocked(false);

      // Track active device session
      await trackSession(uid);

      // Secure local caching
      await cachePrivateKeySecurely(uid, privKey);

      // Log Sign-in
      await logUserActivity(uid, profile.username, 'user_signin');

    } catch (err: any) {
      console.error("Sign in failed:", err);
      throw err;
    } finally {
      setLoading(false);
    }
  };

  // Sign Out user using standard hoisted function
  async function signOutUser() {
    setLoading(true);
    
    // Unsubscribe from active session listener
    if (sessionListenerUnsubscribeRef.current) {
      sessionListenerUnsubscribeRef.current();
      sessionListenerUnsubscribeRef.current = null;
    }
    
    try {
      if (firebaseUser && userProfile) {
        // Log Sign-Out activity in real time
        await logUserActivity(firebaseUser.uid, userProfile.username, 'user_signout');

        // Clear active session in RTDB
        const sessionId = sessionStorage.getItem('copythat_session_id');
        if (sessionId) {
          await remove(ref(db, `sessions/${firebaseUser.uid}/${sessionId}`));
        }
        
        // Mark presence offline
        await set(ref(db, 'users/' + firebaseUser.uid + '/onlineStatus'), 'offline');
        await set(ref(db, 'users/' + firebaseUser.uid + '/lastSeen'), serverTimestamp());
      }
    } catch (e) {
      console.warn("Failed to clear session document on logout:", e);
    }
    
    await signOut(auth);
    setFirebaseUser(null);
    setUserProfile(null);
    setDecryptedPrivateKey(null);
    setIsLocked(false);
    setNeedsProfileSetup(false);
    sessionStorage.clear();
    setLoading(false);
  }

  // Update profile details
  const updateProfileDetails = async (displayName: string, avatarUrl: string) => {
    if (!firebaseUser || !userProfile) return;
    
    try {
      const userRef = ref(db, 'users/' + firebaseUser.uid);
      await update(userRef, {
        displayName,
        avatarUrl
      });
      setUserProfile({
        ...userProfile,
        displayName,
        avatarUrl
      });

      // Log profile details update
      await logUserActivity(firebaseUser.uid, userProfile.username, 'profile_details_update');

    } catch (err) {
      console.error("Failed to update profile details:", err);
      throw err;
    }
  };

  // Update full profile details (including transactional username)
  const updateProfileFull = async (updates: {
    displayName?: string;
    avatarUrl?: string;
    bio?: string;
    lastSeenPrivacy?: 'everyone' | 'contacts' | 'nobody';
    profilePhotoPrivacy?: 'everyone' | 'contacts' | 'nobody';
    bioPrivacy?: 'everyone' | 'contacts' | 'nobody';
    newUsername?: string;
  }) => {
    if (!firebaseUser || !userProfile) return;

    const hasUsernameChange = updates.newUsername && updates.newUsername.toLowerCase().trim() !== userProfile.username;

    try {
      if (hasUsernameChange) {
        const cleanNewUsername = updates.newUsername!.toLowerCase().trim();
        const oldUsername = userProfile.username;
        const newUsernameRef = ref(db, 'usernames/' + cleanNewUsername);

        // Run transaction to reserve new username
        const result = await runTransaction(newUsernameRef, (currentVal) => {
          if (currentVal !== null) {
            return; // Taken
          }
          return { userId: firebaseUser.uid };
        });

        if (!result.committed) {
          throw new Error('Username is already taken');
        }

        // Apply multi-path atomic updates to change username, update profile, and free old username
        const { newUsername, ...restUpdates } = updates;
        const updatesMap: { [path: string]: any } = {
          [`usernames/${oldUsername}`]: null, // Delete old username reservation
          [`users/${firebaseUser.uid}`]: {
            ...userProfile,
            ...restUpdates,
            username: cleanNewUsername
          }
        };

        await update(ref(db), updatesMap);

        setUserProfile({
          ...userProfile,
          ...restUpdates,
          username: cleanNewUsername
        });

        // Log username change activity
        await logUserActivity(firebaseUser.uid, cleanNewUsername, 'profile_username_changed', { oldUsername });

      } else {
        const { newUsername, ...restUpdates } = updates;
        const userRef = ref(db, 'users/' + firebaseUser.uid);
        await update(userRef, restUpdates);
        
        setUserProfile({
          ...userProfile,
          ...restUpdates
        });

        // Log profile full update
        await logUserActivity(firebaseUser.uid, userProfile.username, 'profile_full_update');
      }
    } catch (err) {
      console.error("Failed to update profile details:", err);
      throw err;
    }
  };

  // Block or unblock a user UID
  const toggleBlockUser = async (targetUid: string, block: boolean) => {
    if (!firebaseUser || !userProfile) return;

    try {
      const userRef = ref(db, 'users/' + firebaseUser.uid);
      const currentBlocked = userProfile.blockedUsers || [];
      let updatedBlocked: string[];

      if (block) {
        if (currentBlocked.includes(targetUid)) return;
        updatedBlocked = [...currentBlocked, targetUid];
      } else {
        updatedBlocked = currentBlocked.filter(uid => uid !== targetUid);
      }

      await update(userRef, {
        blockedUsers: updatedBlocked
      });

      setUserProfile({
        ...userProfile,
        blockedUsers: updatedBlocked
      });

      // Log block/unblock activity
      await logUserActivity(firebaseUser.uid, userProfile.username, block ? 'user_blocked' : 'user_unblocked', { targetUid });

    } catch (err) {
      console.error("Failed to update blocked users list:", err);
      throw err;
    }
  };

  const value = {
    firebaseUser,
    userProfile,
    decryptedPrivateKey,
    loading,
    isLocked,
    needsProfileSetup,
    signUp,
    signIn,
    signInWithGoogle,
    signInWithPhone,
    confirmPhoneOtp,
    setupE2EEProfile,
    signOutUser,
    unlockChats,
    updateProfileDetails,
    updateProfileFull,
    toggleBlockUser
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}
