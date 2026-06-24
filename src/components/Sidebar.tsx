import React, { useState, useEffect, useRef } from 'react';
import { useAuth, type UserProfile, logUserActivity } from '../context/AuthContext';
import { db } from '../firebase';
import { 
  ref, 
  set, 
  get, 
  update, 
  remove, 
  onValue, 
  push, 
  query, 
  orderByChild, 
  startAt, 
  endAt, 
  limitToFirst, 
  serverTimestamp 
} from 'firebase/database';
import { 
  Search, 
  LogOut, 
  Settings, 
  Plus, 
  MessageSquare, 
  Image as ImageIcon,
  Send,
  X,
  Loader2,
  Pin
} from 'lucide-react';
import { 
  deriveSharedKey, 
  importPublicKey, 
  decryptMessage,
  encryptMessage,
  arrayBufferToBase64,
  base64ToArrayBuffer
} from '../crypto';
import type { DecryptedStatus } from './StatusViewer';

interface SidebarProps {
  onSelectChat: (chatId: string, partner: UserProfile, sharedKey: CryptoKey) => void;
  activeChatId: string | null;
  onOpenStatus: (statuses: DecryptedStatus[]) => void;
}

interface ChatSession {
  id: string;
  participants: string[];
  typing: { [uid: string]: boolean };
  lastMessage: {
    ciphertext: string;
    iv: string;
    senderId: string;
    timestamp: any;
  } | null;
  partner: UserProfile;
  decryptedLastMessage?: string;
  unreadCount: number;
  pinned?: { [uid: string]: boolean };
}

export function Sidebar({ onSelectChat, activeChatId, onOpenStatus }: SidebarProps) {
  const { userProfile, decryptedPrivateKey, signOutUser, updateProfileFull, toggleBlockUser } = useAuth();
  
  // Search
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserProfile[]>([]);
  const [showResults, setShowResults] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  
  // Chat Sessions
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [derivedKeys, setDerivedKeys] = useState<{ [chatId: string]: CryptoKey }>({});
  const [chatMetas, setChatMetas] = useState<any[]>([]);
  const [partnerProfiles, setPartnerProfiles] = useState<{ [uid: string]: UserProfile }>({});
  
  // Profile settings modal
  const [showSettings, setShowSettings] = useState(false);
  const [newDisplayName, setNewDisplayName] = useState(userProfile?.displayName || '');
  const [newAvatarSvg, setNewAvatarSvg] = useState(userProfile?.avatarUrl || '');
  const [newBio, setNewBio] = useState(userProfile?.bio || '');
  const [newUsername, setNewUsername] = useState(userProfile?.username || '');
  const [lastSeenPrivacy, setLastSeenPrivacy] = useState(userProfile?.lastSeenPrivacy || 'everyone');
  const [profilePhotoPrivacy, setProfilePhotoPrivacy] = useState(userProfile?.profilePhotoPrivacy || 'everyone');
  const [bioPrivacy, setBioPrivacy] = useState(userProfile?.bioPrivacy || 'everyone');
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState('');
  const [blockedUsersProfiles, setBlockedUsersProfiles] = useState<UserProfile[]>([]);
  const [activeSessions, setActiveSessions] = useState<any[]>([]);

  // Notification and load states
  const lastMessageTimesRef = useRef<{ [chatId: string]: number }>({});
  const isFirstLoadRef = useRef(true);
  const prevPartnerIdsStrRef = useRef<string>('');

  const playChime = () => {
    try {
      const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContext) return;
      const ctx = new AudioContext();
      
      const playNote = (time: number, freq: number, duration: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        
        osc.connect(gain);
        gain.connect(ctx.destination);
        
        osc.frequency.value = freq;
        osc.type = 'sine';
        
        gain.gain.setValueAtTime(0, time);
        gain.gain.linearRampToValueAtTime(0.08, time + 0.02); // low volume chime
        gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
        
        osc.start(time);
        osc.stop(time + duration);
      };
      
      const now = ctx.currentTime;
      playNote(now, 587.33, 0.15); // D5
      playNote(now + 0.1, 880, 0.3); // A5
    } catch (e) {
      console.warn("AudioContext chime failed:", e);
    }
  };

  const renderAvatar = (url?: string) => {
    if (!url) return null;
    if (url.startsWith('data:image/svg+xml')) {
      try {
        let svgMarkup = '';
        if (url.includes(';base64,')) {
          const base64Part = url.substring(url.indexOf(';base64,') + 8);
          svgMarkup = decodeURIComponent(escape(atob(base64Part)));
        } else {
          let raw = url;
          if (url.includes(',')) {
            raw = url.substring(url.indexOf(',') + 1);
          }
          svgMarkup = decodeURIComponent(raw);
        }
        svgMarkup = svgMarkup.replace(/%23/g, '#');
        return <div dangerouslySetInnerHTML={{ __html: svgMarkup }} style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }} />;
      } catch (e) {
        console.warn("Failed to render SVG avatar inline, falling back to img:", e);
        return <img src={url} alt="Avatar" style={{ width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover', display: 'block' }} />;
      }
    }
    return <img src={url} alt="Avatar" style={{ width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover', display: 'block' }} />;
  };

  const handleAvatarFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        setNewAvatarSvg(event.target?.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const openSettings = () => {
    setNewDisplayName(userProfile?.displayName || '');
    setNewAvatarSvg(userProfile?.avatarUrl || '');
    setNewBio(userProfile?.bio || '');
    setNewUsername(userProfile?.username || '');
    setLastSeenPrivacy(userProfile?.lastSeenPrivacy || 'everyone');
    setProfilePhotoPrivacy(userProfile?.profilePhotoPrivacy || 'everyone');
    setBioPrivacy(userProfile?.bioPrivacy || 'everyone');
    setSettingsError('');
    setShowSettings(true);
  };

  // Fetch blocked user profiles when Settings modal is open
  useEffect(() => {
    if (!showSettings || !userProfile?.blockedUsers || userProfile.blockedUsers.length === 0) {
      setBlockedUsersProfiles([]);
      return;
    }

    const fetchBlocked = async () => {
      const list: UserProfile[] = [];
      for (const uid of userProfile.blockedUsers || []) {
        try {
          const userSnap = await get(ref(db, 'users/' + uid));
          if (userSnap.exists()) {
            list.push(userSnap.val() as UserProfile);
          }
        } catch (e) {
          console.error("Failed to fetch blocked user profile:", uid, e);
        }
      }
      setBlockedUsersProfiles(list);
    };

    fetchBlocked();
  }, [showSettings, userProfile?.blockedUsers]);

  // Listen to the user's active device sessions when Settings is open
  useEffect(() => {
    if (!showSettings || !userProfile) {
      setActiveSessions([]);
      return;
    }

    const sessionsRef = ref(db, `sessions/${userProfile.uid}`);
    const unsubscribe = onValue(sessionsRef, (snapshot) => {
      const list: any[] = [];
      if (snapshot.exists()) {
        snapshot.forEach(childSnap => {
          list.push(childSnap.val());
        });
      }
      list.sort((a, b) => {
        const tA = a.lastActive || 0;
        const tB = b.lastActive || 0;
        return tB - tA;
      });
      setActiveSessions(list);
    });

    return unsubscribe;
  }, [showSettings, userProfile]);

  const revokeSession = async (sessionId: string) => {
    if (!userProfile) return;
    try {
      await remove(ref(db, `sessions/${userProfile.uid}/${sessionId}`));
      // Log session revoke activity
      await logUserActivity(userProfile.uid, userProfile.username, 'session_revoked', { targetSessionId: sessionId });
    } catch (err) {
      console.error("Failed to revoke session:", err);
    }
  };
  
  // Status Posting
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [statusImage, setStatusImage] = useState<string | null>(null);
  const [postingStatus, setPostingStatus] = useState(false);

  // Status List
  const [statusGroups, setStatusGroups] = useState<{ [username: string]: DecryptedStatus[] }>({});

  // Status Privacy settings
  const [statusPrivacy, setStatusPrivacy] = useState<'all' | 'selected' | 'private'>('all');
  const [selectedPrivacyUids, setSelectedPrivacyUids] = useState<Set<string>>(new Set());

  // Main Chat Page states (swipe, FAB, pin)
  const [showFabMenu, setShowFabMenu] = useState(false);
  const [swipedChatId, setSwipedChatId] = useState<string | null>(null);
  const [touchStartX, setTouchStartX] = useState<number | null>(null);

  const handleTouchStart = (e: React.TouchEvent) => {
    setTouchStartX(e.targetTouches[0].clientX);
  };

  const handleTouchMove = (e: React.TouchEvent, id: string) => {
    if (!touchStartX) return;
    const currentX = e.targetTouches[0].clientX;
    const diff = touchStartX - currentX;

    if (diff > 50) {
      setSwipedChatId(id);
    } else if (diff < -50) {
      setSwipedChatId(null);
    }
  };

  const togglePinChat = async (e: React.MouseEvent, chatSession: ChatSession) => {
    e.stopPropagation();
    if (!userProfile) return;

    const isPinned = chatSession.pinned?.[userProfile.uid] || false;
    try {
      const updates: { [path: string]: any } = {};
      updates[`chats/${chatSession.id}/pinned/${userProfile.uid}`] = !isPinned;
      updates[`user_chats/${userProfile.uid}/${chatSession.id}/pinned/${userProfile.uid}`] = !isPinned;
      await update(ref(db), updates);
      // Log pin activity
      await logUserActivity(userProfile.uid, userProfile.username, !isPinned ? 'chat_pinned' : 'chat_unpinned', { chatId: chatSession.id });
    } catch (err) {
      console.error("Toggle pin failed:", err);
    }
  };

  // New Chat Modal
  const [showNewChatModal, setShowNewChatModal] = useState(false);
  const [newChatSearchQuery, setNewChatSearchQuery] = useState('');
  const [newChatSearchResults, setNewChatSearchResults] = useState<UserProfile[]>([]);
  const [newChatSearchLoading, setNewChatSearchLoading] = useState(false);

  // Group creation modal
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [selectedMembers, setSelectedMembers] = useState<Set<string>>(new Set());
  const [creatingGroup, setCreatingGroup] = useState(false);

  const toggleMemberSelection = (uid: string) => {
    setSelectedMembers(prev => {
      const next = new Set(prev);
      if (next.has(uid)) {
        next.delete(uid);
      } else {
        next.add(uid);
      }
      return next;
    });
  };

  const handleCreateGroup = async () => {
    if (!groupName.trim() || selectedMembers.size === 0 || !userProfile || !decryptedPrivateKey) return;
    setCreatingGroup(true);

    try {
      // 1. Generate a random group key (256-bit AES-GCM)
      const groupKey = await window.crypto.subtle.generateKey(
        { name: 'AES-GCM', length: 256 },
        true,
        ['encrypt', 'decrypt']
      );

      const exportedKey = await window.crypto.subtle.exportKey('raw', groupKey);
      const exportedBase64 = arrayBufferToBase64(exportedKey);

      // 2. We need a unique ID for the new chat
      const chatsRef = ref(db, 'chats');
      const newChatRef = push(chatsRef);
      const chatId = newChatRef.key;
      if (!chatId) throw new Error("Failed to generate chat ID");

      // 3. For each selected participant (plus ourselves), encrypt the group key using ECDH shared secret
      const participantsList = [userProfile.uid, ...Array.from(selectedMembers)];
      const myPubKeyJWK = userProfile.publicKey;

      const updates: { [path: string]: any } = {};

      for (const pUid of participantsList) {
        let peerProfile: UserProfile;
        if (pUid === userProfile.uid) {
          peerProfile = userProfile;
        } else {
          const session = sessions.find(s => s.partner.uid === pUid);
          if (session) {
            peerProfile = session.partner;
          } else {
            const pSnap = await get(ref(db, `users/${pUid}`));
            peerProfile = pSnap.val() as UserProfile;
          }
        }

        const peerPubKey = await importPublicKey(peerProfile.publicKey);
        const sharedSecret = await deriveSharedKey(decryptedPrivateKey, peerPubKey);
        const encryptedKeyPackage = await encryptMessage(exportedBase64, sharedSecret);

        updates[`chats/${chatId}/keys/${pUid}`] = {
          ciphertext: encryptedKeyPackage.ciphertext,
          iv: encryptedKeyPackage.iv,
          creatorPublicKey: myPubKeyJWK
        };

        const participantsMap = participantsList.reduce((acc, uid) => ({ ...acc, [uid]: true }), {});

        // Write user_chats entry for each participant
        updates[`user_chats/${pUid}/${chatId}`] = {
          id: chatId,
          isGroup: true,
          groupName: groupName.trim(),
          participants: participantsMap,
          typing: participantsList.reduce((acc, uid) => ({ ...acc, [uid]: false }), {}),
          lastMessage: null,
          unreadCount: 0,
          createdAt: serverTimestamp()
        };
      }

      const participantsMap = participantsList.reduce((acc, uid) => ({ ...acc, [uid]: true }), {});

      // Create the chat document in chats node
      updates[`chats/${chatId}`] = {
        isGroup: true,
        groupName: groupName.trim(),
        participants: participantsMap,
        typing: participantsList.reduce((acc, uid) => ({ ...acc, [uid]: false }), {}),
        lastMessage: null,
        createdAt: serverTimestamp()
      };

      // Apply multi-path update
      await update(ref(db), updates);

      // Log group creation activity
      await logUserActivity(userProfile.uid, userProfile.username, 'group_created', { chatId, groupName: groupName.trim() });

      // 5. Clean up modal states
      setGroupName('');
      setSelectedMembers(new Set());
      setShowGroupModal(false);
    } catch (err) {
      console.error("Group creation failed:", err);
    } finally {
      setCreatingGroup(false);
    }
  };

  // 1. Listen for chats the user is participant in via denormalized /user_chats path
  useEffect(() => {
    if (!userProfile) return;
    const userChatsRef = ref(db, `user_chats/${userProfile.uid}`);
    const unsubscribe = onValue(userChatsRef, (snapshot) => {
      const list: any[] = [];
      if (snapshot.exists()) {
        snapshot.forEach((childSnap) => {
          list.push({
            id: childSnap.key,
            ...childSnap.val()
          });
        });
      }
      setChatMetas(list);
    });
    return unsubscribe;
  }, [userProfile?.uid]);

  // Listen to unique partner profiles in real-time
  useEffect(() => {
    if (!userProfile || chatMetas.length === 0) {
      setPartnerProfiles({});
      prevPartnerIdsStrRef.current = '';
      return;
    }

    const partnerIds = Array.from(
      new Set(
        chatMetas
          .filter(meta => !meta.isGroup && meta.participants)
          .map(meta => {
            const parts = Array.isArray(meta.participants) ? meta.participants : Object.keys(meta.participants || {});
            return parts.find((id: string) => id !== userProfile.uid);
          })
          .filter(Boolean) as string[]
      )
    ).sort();

    const partnerIdsStr = partnerIds.join(',');
    if (partnerIdsStr === prevPartnerIdsStrRef.current) {
      return; // Do nothing if the list of unique partner IDs is the same!
    }
    prevPartnerIdsStrRef.current = partnerIdsStr;

    const unsubscribes: (() => void)[] = [];
    
    partnerIds.forEach(pId => {
      const partnerRef = ref(db, `users/${pId}`);
      const unsub = onValue(partnerRef, (snapshot) => {
        if (snapshot.exists()) {
          const profile = snapshot.val() as UserProfile;
          setPartnerProfiles(prev => ({
            ...prev,
            [pId]: profile
          }));
        }
      });
      unsubscribes.push(unsub);
    });

    return () => {
      unsubscribes.forEach(unsub => unsub());
    };
  }, [chatMetas, userProfile?.uid]);

  // Assemble the final sessions list
  useEffect(() => {
    if (!userProfile || !decryptedPrivateKey) return;

    const assembleSessions = async () => {
      const sessionsList: ChatSession[] = [];

      for (const chatData of chatMetas) {
        let partnerData: UserProfile;
        let sharedKey = derivedKeys[chatData.id];

        if (chatData.isGroup) {
          partnerData = {
            uid: chatData.id,
            username: 'Group',
            displayName: chatData.groupName || 'Group Chat',
            publicKey: '',
            onlineStatus: 'offline',
            lastSeen: null,
            createdAt: null,
            avatarUrl: (() => {
              const gpInitials = (chatData.groupName || 'GP').substring(0, 2).toUpperCase();
              const gpSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><rect width="100" height="100" fill="#10b981" opacity="0.15"/><text x="50" y="55" font-family="'Inter', sans-serif" font-weight="bold" font-size="36" fill="#10b981" text-anchor="middle">${gpInitials}</text></svg>`;
              return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(gpSvg)))}`;
            })(),
            encryptedPrivateKey: { ciphertext: '', iv: '', salt: '' }
          };

          // Decrypt group key package
          if (!sharedKey && decryptedPrivateKey) {
            try {
              const keySnap = await get(ref(db, `chats/${chatData.id}/keys/${userProfile.uid}`));
              if (keySnap.exists()) {
                const keyData = keySnap.val();
                const peerPubKeyStr = keyData.creatorPublicKey || userProfile.publicKey;
                const peerPubKey = await importPublicKey(peerPubKeyStr);
                const sharedSecret = await deriveSharedKey(decryptedPrivateKey, peerPubKey);

                const decryptedKeyBase64 = await decryptMessage(
                  {
                    ciphertext: keyData.ciphertext,
                    iv: keyData.iv
                  },
                  sharedSecret
                );

                const groupKeyBuffer = base64ToArrayBuffer(decryptedKeyBase64);
                sharedKey = await window.crypto.subtle.importKey(
                  'raw',
                  groupKeyBuffer,
                  { name: 'AES-GCM' },
                  true,
                  ['encrypt', 'decrypt']
                );
                setDerivedKeys(prev => ({ ...prev, [chatData.id]: sharedKey }));
              }
            } catch (err) {
              console.error("Failed to decrypt group key", chatData.id, err);
            }
          }
        } else {
          // 1-to-1 chat
          const parts = Array.isArray(chatData.participants) ? chatData.participants : Object.keys(chatData.participants || {});
          const partnerId = parts.find((id: string) => id !== userProfile.uid);
          if (!partnerId) continue;

          const cachedPartner = partnerProfiles[partnerId];
          if (!cachedPartner) continue;
          partnerData = cachedPartner;

          if (!sharedKey && decryptedPrivateKey) {
            try {
              const partnerPubKey = await importPublicKey(partnerData.publicKey);
              sharedKey = await deriveSharedKey(decryptedPrivateKey, partnerPubKey);
              setDerivedKeys(prev => ({ ...prev, [chatData.id]: sharedKey }));
            } catch (e) {
              console.error("Key derivation failed for chat", chatData.id, e);
            }
          }
        }

        // Decrypt last message
        let decryptedLastMsg = '';
        if (chatData.lastMessage && sharedKey) {
          try {
            decryptedLastMsg = await decryptMessage(
              {
                ciphertext: chatData.lastMessage.ciphertext,
                iv: chatData.lastMessage.iv
              },
              sharedKey
            );
            if (decryptedLastMsg.startsWith('data:image')) {
              decryptedLastMsg = '📷 Photo';
            } else if (decryptedLastMsg.startsWith('data:audio')) {
              decryptedLastMsg = '🎵 Voice message';
            } else if (decryptedLastMsg.length > 30) {
              decryptedLastMsg = decryptedLastMsg.substring(0, 30) + '...';
            }
          } catch (err) {
            decryptedLastMsg = '[Encrypted Message]';
          }
        } else if (chatData.lastMessage) {
          decryptedLastMsg = '[Securing Channel...]';
        }

        sessionsList.push({
          id: chatData.id,
          participants: chatData.participants || [],
          typing: chatData.typing || {},
          lastMessage: chatData.lastMessage || null,
          partner: partnerData,
          decryptedLastMessage: decryptedLastMsg,
          unreadCount: chatData.unreadCount || 0,
          pinned: chatData.pinned || {}
        });
      }

      // Sort by pinned (descending), then by last message timestamp (descending)
      sessionsList.sort((a, b) => {
        const isPinnedA = a.pinned?.[userProfile.uid] ? 1 : 0;
        const isPinnedB = b.pinned?.[userProfile.uid] ? 1 : 0;

        if (isPinnedA !== isPinnedB) {
          return isPinnedB - isPinnedA;
        }

        const timeA = a.lastMessage?.timestamp || 0;
        const timeB = b.lastMessage?.timestamp || 0;
        return timeB - timeA;
      });

      // Notification Trigger logic
      const newTimes: { [chatId: string]: number } = {};
      let triggerNotification = false;
      let targetSession: ChatSession | null = null;

      for (const s of sessionsList) {
        const msgTime = s.lastMessage?.timestamp || 0;
        newTimes[s.id] = msgTime;

        if (!isFirstLoadRef.current && msgTime > 0) {
          const prevTime = lastMessageTimesRef.current[s.id] || 0;
          const isNewer = msgTime > prevTime;
          const isFromOther = s.lastMessage?.senderId !== userProfile?.uid;
          const isNotActive = s.id !== activeChatId;

          if (isNewer && isFromOther && isNotActive) {
            triggerNotification = true;
            targetSession = s;
          }
        }
      }

      lastMessageTimesRef.current = { ...lastMessageTimesRef.current, ...newTimes };
      if (isFirstLoadRef.current && sessionsList.length > 0) {
        isFirstLoadRef.current = false;
      }

      if (triggerNotification && targetSession) {
        playChime();
        const event = new CustomEvent('copythat_notification', {
          detail: {
            chatId: targetSession.id,
            displayName: targetSession.partner.displayName,
            avatarUrl: targetSession.partner.avatarUrl,
            message: targetSession.decryptedLastMessage || 'New message'
          }
        });
        window.dispatchEvent(event);
      }

      setSessions(sessionsList);
    };

    assembleSessions();
  }, [chatMetas, partnerProfiles, userProfile?.uid, decryptedPrivateKey, derivedKeys, activeChatId]);

  // Handle URL deep-linking on sessions load
  useEffect(() => {
    const checkDeepLink = () => {
      if (sessions.length === 0 || !userProfile) return;

      const params = new URLSearchParams(window.location.search);
      const deepLinkChatId = params.get('chatId');
      if (deepLinkChatId) {
        const matchedSession = sessions.find(s => s.id === deepLinkChatId);
        if (matchedSession) {
          onSelectChat(matchedSession.id, matchedSession.partner, derivedKeys[matchedSession.id]);
          
          // Clear query parameter to keep url clean
          const newUrl = window.location.pathname;
          window.history.replaceState({}, document.title, newUrl);
        }
      }
    };

    checkDeepLink();

    window.addEventListener('copythat_deeplink_click', checkDeepLink);
    return () => window.removeEventListener('copythat_deeplink_click', checkDeepLink);
  }, [sessions, userProfile, derivedKeys]);

  // 2. Fetch and decrypt statuses shared with the user
  useEffect(() => {
    if (!userProfile || !decryptedPrivateKey) return;

    // Filter statuses from the last 24 hours client-side because RTDB queries are limited
    const yesterday = Date.now() - 24 * 60 * 60 * 1000;
    const statusesRef = ref(db, 'statuses');

    const unsubscribe = onValue(statusesRef, async (snapshot) => {
      const groups: { [username: string]: DecryptedStatus[] } = {};
      if (!snapshot.exists()) {
        setStatusGroups({});
        return;
      }

      const allStatuses = snapshot.val();
      for (const statusId of Object.keys(allStatuses)) {
        const sData = allStatuses[statusId];
        const statusCreatedAt = sData.createdAt || 0;
        if (statusCreatedAt < yesterday) continue;

        // Skip if not mine and not shared with me
        const isMine = sData.userId === userProfile.uid;
        const sharedWithMe = sData.keys && sData.keys[userProfile.uid];
        
        if (!isMine && !sharedWithMe) continue;

        try {
          let decryptedContent = '';
          
          if (isMine) {
            const myPubKey = await importPublicKey(userProfile.publicKey);
            const sharedSecret = await deriveSharedKey(decryptedPrivateKey, myPubKey);
            const encryptedStatusKey = sData.keys[userProfile.uid];
            
            // Decrypt status symmetric key
            const statusKeyBytes = await decryptMessage(
              {
                ciphertext: encryptedStatusKey.ciphertext,
                iv: encryptedStatusKey.iv
              },
              sharedSecret
            );
            
            // Import status key
            const statusKeyBuffer = base64ToArrayBuffer(statusKeyBytes);
            const statusAesKey = await window.crypto.subtle.importKey(
              'raw',
              statusKeyBuffer,
              { name: 'AES-GCM' },
              true,
              ['decrypt']
            );

            // Decrypt content
            decryptedContent = await decryptMessage(
              {
                ciphertext: sData.ciphertext,
                iv: sData.iv
              },
              statusAesKey
            );
          } else {
            // Shared status: fetch creator details to get their public key from RTDB
            const creatorSnap = await get(ref(db, `users/${sData.userId}`));
            if (!creatorSnap.exists()) continue;
            const creatorProfile = creatorSnap.val() as UserProfile;

            // Derive shared secret
            const creatorPubKey = await importPublicKey(creatorProfile.publicKey);
            const sharedSecret = await deriveSharedKey(decryptedPrivateKey, creatorPubKey);

            // Decrypt the status key package shared with me
            const encryptedStatusKey = sData.keys[userProfile.uid];
            const statusKeyBytes = await decryptMessage(
              {
                ciphertext: encryptedStatusKey.ciphertext,
                iv: encryptedStatusKey.iv
              },
              sharedSecret
            );

            const statusKeyBuffer = base64ToArrayBuffer(statusKeyBytes);
            const statusAesKey = await window.crypto.subtle.importKey(
              'raw',
              statusKeyBuffer,
              { name: 'AES-GCM' },
              true,
              ['decrypt']
            );

            // Decrypt content
            decryptedContent = await decryptMessage(
              {
                ciphertext: sData.ciphertext,
                iv: sData.iv
              },
              statusAesKey
            );
          }

          // Gather viewers list
          const viewersList = sData.viewers ? Object.keys(sData.viewers) : [];

          // Get creator avatar
          let avatarUrl = '';
          if (sData.userId === userProfile.uid) {
            avatarUrl = userProfile.avatarUrl || '';
          } else {
            const creatorSnap = await get(ref(db, `users/${sData.userId}`));
            avatarUrl = creatorSnap.val()?.avatarUrl || '';
          }

          const decryptedItem: DecryptedStatus = {
            id: statusId,
            userId: sData.userId,
            creatorUsername: sData.creatorUsername,
            mediaType: sData.mediaType,
            content: decryptedContent,
            createdAt: sData.createdAt,
            viewers: viewersList,
            avatarUrl
          };

          if (!groups[sData.creatorUsername]) {
            groups[sData.creatorUsername] = [];
          }
          groups[sData.creatorUsername].push(decryptedItem);

        } catch (e) {
          console.error("Failed to decrypt status update", statusId, e);
        }
      }

      // Sort status updates within each group by timestamp ascending
      Object.keys(groups).forEach(username => {
        groups[username].sort((a, b) => {
          const timeA = a.createdAt || 0;
          const timeB = b.createdAt || 0;
          return timeA - timeB;
        });
      });

      setStatusGroups(groups);
    });

    return unsubscribe;
  }, [userProfile, decryptedPrivateKey]);

  // 2.5 Client-side auto-delete expired statuses of the user
  useEffect(() => {
    if (!userProfile) return;

    const cleanupExpiredStatuses = async () => {
      try {
        const yesterday = Date.now() - 24 * 60 * 60 * 1000;
        const statusesSnap = await get(ref(db, 'statuses'));
        if (statusesSnap.exists()) {
          const allStatuses = statusesSnap.val();
          for (const key of Object.keys(allStatuses)) {
            const status = allStatuses[key];
            if (status.userId === userProfile.uid && status.createdAt < yesterday) {
              await remove(ref(db, `statuses/${key}`));
            }
          }
        }
      } catch (err) {
        console.error("Auto-delete cleanup failed:", err);
      }
    };

    cleanupExpiredStatuses();
  }, [userProfile]);

  // 3. Debounced Prefix Username Search (Telegram-Style)
  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults([]);
      setSearchLoading(false);
      setShowResults(false);
      return;
    }

    setShowResults(true);
    setSearchLoading(true);

    const delayDebounceFn = setTimeout(async () => {
      try {
        const cleanQuery = searchQuery.trim().toLowerCase();
        
        // RTDB prefix search query limited to 5 results to save reads
        const usersRef = ref(db, 'users');
        const searchQueryRef = query(
          usersRef,
          orderByChild('username'),
          startAt(cleanQuery),
          endAt(cleanQuery + '\uf8ff'),
          limitToFirst(5)
        );

        const snap = await get(searchQueryRef);
        const results: UserProfile[] = [];
        if (snap.exists()) {
          snap.forEach(childSnap => {
            const data = childSnap.val() as UserProfile;
            if (userProfile && data.uid !== userProfile.uid) {
              results.push(data);
            }
          });
        }
        setSearchResults(results);
      } catch (err) {
        console.error("Debounced prefix search error:", err);
      } finally {
        setSearchLoading(false);
      }
    }, 300);

    return () => clearTimeout(delayDebounceFn);
  }, [searchQuery, userProfile]);

  // 3.5 Debounced Search inside New Chat modal
  useEffect(() => {
    if (!newChatSearchQuery.trim()) {
      setNewChatSearchResults([]);
      setNewChatSearchLoading(false);
      return;
    }

    setNewChatSearchLoading(true);

    const delayDebounceFn = setTimeout(async () => {
      try {
        const cleanQuery = newChatSearchQuery.trim().toLowerCase();
        const usersRef = ref(db, 'users');
        const searchQueryRef = query(
          usersRef,
          orderByChild('username'),
          startAt(cleanQuery),
          endAt(cleanQuery + '\uf8ff'),
          limitToFirst(5)
        );

        const snap = await get(searchQueryRef);
        const results: UserProfile[] = [];
        if (snap.exists()) {
          snap.forEach(childSnap => {
            const data = childSnap.val() as UserProfile;
            if (userProfile && data.uid !== userProfile.uid) {
              results.push(data);
            }
          });
        }
        setNewChatSearchResults(results);
      } catch (err) {
        console.error("Debounced prefix search error in modal:", err);
      } finally {
        setNewChatSearchLoading(false);
      }
    }, 300);

    return () => clearTimeout(delayDebounceFn);
  }, [newChatSearchQuery, userProfile]);

  // 4. Select or Create Chat Room
  const startChat = async (partner: UserProfile) => {
    if (!userProfile || !decryptedPrivateKey) return;

    const chatId = [userProfile.uid, partner.uid].sort().join('_');
    const chatRef = ref(db, `chats/${chatId}`);
    const chatSnap = await get(chatRef);

    if (!chatSnap.exists()) {
      const participantsMap = {
        [userProfile.uid]: true,
        [partner.uid]: true
      };
      const initialChat = {
        isGroup: false,
        participants: participantsMap,
        typing: {
          [userProfile.uid]: false,
          [partner.uid]: false
        },
        lastMessage: null,
        createdAt: serverTimestamp()
      };

      const updates: { [path: string]: any } = {};
      updates[`chats/${chatId}`] = initialChat;
      
      // Create user_chats metadata for both participants
      updates[`user_chats/${userProfile.uid}/${chatId}`] = {
        id: chatId,
        isGroup: false,
        participants: participantsMap,
        typing: {
          [userProfile.uid]: false,
          [partner.uid]: false
        },
        lastMessage: null,
        unreadCount: 0,
        createdAt: serverTimestamp()
      };
      
      updates[`user_chats/${partner.uid}/${chatId}`] = {
        id: chatId,
        isGroup: false,
        participants: participantsMap,
        typing: {
          [userProfile.uid]: false,
          [partner.uid]: false
        },
        lastMessage: null,
        unreadCount: 0,
        createdAt: serverTimestamp()
      };

      await update(ref(db), updates);

      // Log chat start activity
      await logUserActivity(userProfile.uid, userProfile.username, 'chat_started', { chatId, partnerUid: partner.uid, partnerUsername: partner.username });
    }

    // Derive shared key
    let sharedKey = derivedKeys[chatId];
    if (!sharedKey) {
      const partnerPubKey = await importPublicKey(partner.publicKey);
      sharedKey = await deriveSharedKey(decryptedPrivateKey, partnerPubKey);
      setDerivedKeys(prev => ({ ...prev, [chatId]: sharedKey }));
    }

    onSelectChat(chatId, partner, sharedKey);
    setSearchQuery('');
    setShowResults(false);
  };

  // 5. Post Status update
  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        setStatusImage(event.target?.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const postStatus = async () => {
    if ((!statusText && !statusImage) || !userProfile || !decryptedPrivateKey) return;
    setPostingStatus(true);

    try {
      // 1. Generate a temporary AES key for the status content
      const statusAesKey = await window.crypto.subtle.generateKey(
        { name: 'AES-GCM', length: 256 },
        true,
        ['encrypt', 'decrypt']
      );

      // Export status symmetric key bytes
      const rawStatusKey = await window.crypto.subtle.exportKey('raw', statusAesKey);
      const rawStatusKeyBase64 = arrayBufferToBase64(rawStatusKey);

      // 2. Encrypt status content
      const isVideo = statusImage && statusImage.startsWith('data:video/');
      const mediaType = isVideo ? 'video' : (statusImage ? 'image' : 'text');
      const content = statusImage ? statusImage : statusText;
      const encryptedContent = await encryptMessage(content, statusAesKey);

      // 3. Encrypt the status AES key for targeted participants
      const keysMap: { [uid: string]: any } = {};

      // Include ourselves so we can decrypt it in our viewer
      const myPubKey = await importPublicKey(userProfile.publicKey);
      const mySharedSecret = await deriveSharedKey(decryptedPrivateKey, myPubKey);
      const myEncryptedKey = await encryptMessage(rawStatusKeyBase64, mySharedSecret);
      keysMap[userProfile.uid] = myEncryptedKey;

      // Filter sessions based on privacy setting
      let targetSessions = sessions;
      if (statusPrivacy === 'selected') {
        targetSessions = sessions.filter(s => selectedPrivacyUids.has(s.partner.uid));
      } else if (statusPrivacy === 'private') {
        targetSessions = [];
      }

      const targetUids = [userProfile.uid]; // Include ourselves so we can fetch our own updates

      // Include target partners in our sessions
      for (const s of targetSessions) {
        if (s.partner.username === 'Group') continue; // Skip group chat targets
        try {
          const partnerPubKey = await importPublicKey(s.partner.publicKey);
          const sharedSecret = await deriveSharedKey(decryptedPrivateKey, partnerPubKey);
          const encryptedKey = await encryptMessage(rawStatusKeyBase64, sharedSecret);
          keysMap[s.partner.uid] = encryptedKey;
          targetUids.push(s.partner.uid);
        } catch (err) {
          console.error("Failed to share status key with partner", s.partner.uid, err);
        }
      }

      // 4. Save to RTDB
      const statusRef = push(ref(db, 'statuses'));
      const statusId = statusRef.key;
      if (!statusId) throw new Error("Failed to generate status ID");

      await set(statusRef, {
        id: statusId,
        userId: userProfile.uid,
        creatorUsername: userProfile.username,
        ciphertext: encryptedContent.ciphertext,
        iv: encryptedContent.iv,
        mediaType,
        keys: keysMap,
        viewers: {},
        sharedWith: targetUids,
        createdAt: serverTimestamp()
      });

      // Log status posted activity
      await logUserActivity(userProfile.uid, userProfile.username, 'status_posted', { statusId, mediaType });

      setStatusText('');
      setStatusImage(null);
      setStatusPrivacy('all');
      setSelectedPrivacyUids(new Set());
      setShowStatusModal(false);
    } catch (err) {
      console.error("Posting status failed:", err);
    } finally {
      setPostingStatus(false);
    }
  };

  const handleSaveProfile = async () => {
    if (!newDisplayName.trim()) {
      setSettingsError('Display Name cannot be empty.');
      return;
    }
    if (!newUsername.trim()) {
      setSettingsError('Username cannot be empty.');
      return;
    }
    const cleanUsername = newUsername.trim().toLowerCase();
    const usernameRegex = /^[a-z0-9_]{3,20}$/;
    if (!usernameRegex.test(cleanUsername)) {
      setSettingsError('Username must be 3-20 characters long and contain only lowercase letters, numbers, and underscores.');
      return;
    }

    setSavingSettings(true);
    setSettingsError('');
    try {
      await updateProfileFull({
        displayName: newDisplayName.trim(),
        avatarUrl: newAvatarSvg,
        bio: newBio.trim(),
        lastSeenPrivacy: lastSeenPrivacy as any,
        profilePhotoPrivacy: profilePhotoPrivacy as any,
        bioPrivacy: bioPrivacy as any,
        newUsername: cleanUsername
      });
      setShowSettings(false);
    } catch (e: any) {
      setSettingsError(e.message || 'Failed to update profile details.');
    } finally {
      setSavingSettings(false);
    }
  };

  const generateRandomAvatar = () => {
    const letters = '0123456789ABCDEF';
    let color = '#';
    for (let i = 0; i < 6; i++) {
      color += letters[Math.floor(Math.random() * 16)];
    }
    const initials = (newUsername || userProfile?.username || '').substring(0, 2).toUpperCase();
    const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><rect width="100" height="100" fill="${color}" opacity="0.15"/><text x="50" y="55" font-family="'Inter', sans-serif" font-weight="bold" font-size="36" fill="${color}" text-anchor="middle">${initials}</text></svg>`;
    const base64Svg = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svgMarkup)))}`;
    setNewAvatarSvg(base64Svg);
  };

  return (
    <div className="dashboard-sidebar">
      {/* Sidebar Header */}
      <div className="sidebar-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div className="user-avatar" style={{ width: '38px', height: '38px' }}>
            {renderAvatar(userProfile?.avatarUrl)}
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: '14px' }}>{userProfile?.displayName}</div>
            <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>@{userProfile?.username}</div>
          </div>
        </div>
        <div className="sidebar-actions">
          <button className="btn-icon" onClick={() => setShowNewChatModal(true)} title="New Chat / Add Contact">
            <Plus size={18} />
          </button>
          <button className="btn-icon" onClick={openSettings} title="Profile Settings">
            <Settings size={18} />
          </button>
          <button className="btn-icon" onClick={signOutUser}>
            <LogOut size={18} />
          </button>
        </div>
      </div>

      {/* Username Search */}
      <div className="search-container">
        <div className="search-input-wrapper">
          {searchLoading ? (
            <Loader2 size={16} className="search-icon animate-spin" style={{ color: 'var(--primary)' }} />
          ) : (
            <Search size={16} className="search-icon" />
          )}
          <input
            type="text"
            className="search-input"
            placeholder="Search username..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
        </div>

        {/* Search Results Dropdown */}
        {showResults && (
          <div className="search-results">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 16px', borderBottom: '1px solid var(--border-color-solid)', fontSize: '11px', color: 'var(--text-secondary)' }}>
              <span>Search Results</span>
              <X size={14} style={{ cursor: 'pointer' }} onClick={() => setShowResults(false)} />
            </div>
            {searchLoading ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '20px', fontSize: '13px', color: 'var(--text-secondary)' }}>
                <Loader2 size={14} className="animate-spin" />
                <span>Searching globally...</span>
              </div>
            ) : searchResults.length === 0 ? (
              <div style={{ padding: '16px', textAlign: 'center', fontSize: '13px', color: 'var(--text-muted)' }}>
                No users found.
              </div>
            ) : (
              searchResults.map(p => {
                const amIBlocked = p.blockedUsers?.includes(userProfile?.uid || '') || false;
                const isPartnerBlocked = userProfile?.blockedUsers?.includes(p.uid) || false;
                const isContact = sessions.some(s => s.partner.uid === p.uid);
                const shouldHidePhoto = amIBlocked || isPartnerBlocked || p.profilePhotoPrivacy === 'nobody' || (p.profilePhotoPrivacy === 'contacts' && !isContact);
                const displayAvatarUrl = shouldHidePhoto 
                  ? `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><rect width="100" height="100" fill="%2394a3b8" opacity="0.15"/><text x="50" y="55" font-family="'Inter', sans-serif" font-weight="bold" font-size="36" fill="%2394a3b8" text-anchor="middle">?</text></svg>`
                  : p.avatarUrl;
                return (
                  <div key={p.uid} className="search-result-item" onClick={() => startChat(p)}>
                    <div className="user-avatar" style={{ width: '32px', height: '32px' }}>
                      {renderAvatar(displayAvatarUrl)}
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      <span style={{ fontSize: '13px', fontWeight: 600 }}>{p.displayName}</span>
                      <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>@{p.username}</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Status Bar */}
      <div className="status-bar">
        {/* Plus Button to add my status */}
        <div className="status-item" onClick={() => setShowStatusModal(true)}>
          <div className="status-avatar-wrapper">
            <div className="status-ring my-status" />
            <div className="user-avatar" style={{ width: '48px', height: '48px' }}>
              {renderAvatar(userProfile?.avatarUrl)}
            </div>
            <div className="status-add-btn">
              <Plus size={10} strokeWidth={4} />
            </div>
          </div>
          <span className="status-name">My Status</span>
        </div>

        {/* List other people's statuses */}
        {Object.keys(statusGroups).map(username => {
          const group = statusGroups[username];
          const hasUnviewed = true; // For now default to active colored ring
          const lastStatus = group[group.length - 1];

          // Skip rendering if group is empty
          if (group.length === 0) return null;

          return (
            <div 
              key={username} 
              className="status-item" 
              onClick={() => onOpenStatus(group)}
            >
              <div className="status-avatar-wrapper">
                <div className={`status-ring ${!hasUnviewed ? 'viewed' : ''}`} />
                <div className="user-avatar" style={{ width: '48px', height: '48px' }}>
                  {renderAvatar(lastStatus.avatarUrl)}
                </div>
              </div>
              <span className="status-name">{username}</span>
            </div>
          );
        })}
      </div>

      {/* Chat Session List */}
      <div className="chat-list" style={{ position: 'relative' }}>
        {sessions.length === 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', padding: '60px 40px', color: 'var(--text-muted)', textAlign: 'center' }}>
            <MessageSquare size={36} opacity={0.4} />
            <div style={{ fontSize: '13px' }}>No secure conversations yet. Search above to begin.</div>
          </div>
        ) : (
          sessions.map(s => {
            const isTyping = s.partner.username === 'Group'
              ? Object.keys(s.typing || {}).some(uid => uid !== userProfile?.uid && s.typing[uid] === true)
              : s.typing?.[s.partner.uid];
            const isPinned = s.pinned?.[userProfile?.uid || ''] || false;
            return (
              <div 
                key={s.id} 
                className="chat-item-wrapper"
                style={{ position: 'relative', overflow: 'hidden' }}
              >
                {/* Swipe Underlay pin button */}
                <div 
                  style={{ 
                    position: 'absolute', 
                    right: 0, 
                    top: 0, 
                    bottom: 0, 
                    width: '60px', 
                    backgroundColor: 'var(--primary-glow)', 
                    display: 'flex', 
                    alignItems: 'center', 
                    justifyContent: 'center',
                    borderLeft: '1px solid var(--border-color-solid)',
                    zIndex: 1
                  }}
                >
                  <button 
                    className="btn-icon" 
                    onClick={(e) => {
                      togglePinChat(e, s);
                      setSwipedChatId(null);
                    }}
                    title={isPinned ? "Unpin Chat" : "Pin Chat"}
                    style={{ color: 'var(--primary)', cursor: 'pointer' }}
                  >
                    <Pin size={16} fill={isPinned ? "var(--primary)" : "none"} style={{ transform: 'rotate(45deg)' }} />
                  </button>
                </div>

                {/* Swipe Overlay Chat Item */}
                <div 
                  className={`chat-item ${activeChatId === s.id ? 'active' : ''}`}
                  onClick={() => {
                    if (swipedChatId === s.id) {
                      setSwipedChatId(null);
                    } else {
                      onSelectChat(s.id, s.partner, derivedKeys[s.id]);
                    }
                  }}
                  onTouchStart={(e) => handleTouchStart(e)}
                  onTouchMove={(e) => handleTouchMove(e, s.id)}
                  style={{ 
                    transform: swipedChatId === s.id ? 'translateX(-60px)' : 'translateX(0)',
                    transition: 'transform 0.2s ease',
                    zIndex: 2,
                    position: 'relative',
                    backgroundColor: 'var(--bg-card)'
                  }}
                >
                  <div className="avatar-wrapper">
                    <div className="user-avatar">
                      {(() => {
                        const isGroup = s.partner.username === 'Group';
                        const amIBlocked = !isGroup && (s.partner.blockedUsers?.includes(userProfile?.uid || '') || false);
                        const isPartnerBlocked = !isGroup && (userProfile?.blockedUsers?.includes(s.partner.uid) || false);
                        const photoPrivacy = s.partner.profilePhotoPrivacy || 'everyone';
                        const shouldHidePhoto = !isGroup && (amIBlocked || isPartnerBlocked || photoPrivacy === 'nobody');
                        const displayAvatarUrl = shouldHidePhoto 
                          ? `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><rect width="100" height="100" fill="%2394a3b8" opacity="0.15"/><text x="50" y="55" font-family="'Inter', sans-serif" font-weight="bold" font-size="36" fill="%2394a3b8" text-anchor="middle">?</text></svg>`
                          : s.partner.avatarUrl;
                        return renderAvatar(displayAvatarUrl);
                      })()}
                    </div>
                    <div className={`status-dot ${(() => {
                      const isGroup = s.partner.username === 'Group';
                      const amIBlocked = !isGroup && (s.partner.blockedUsers?.includes(userProfile?.uid || '') || false);
                      const isPartnerBlocked = !isGroup && (userProfile?.blockedUsers?.includes(s.partner.uid) || false);
                      const lastSeenPriv = s.partner.lastSeenPrivacy || 'everyone';
                      const shouldHideOnlineStatus = !isGroup && (amIBlocked || isPartnerBlocked || lastSeenPriv === 'nobody');
                      return s.partner.onlineStatus === 'online' && !shouldHideOnlineStatus ? 'online' : '';
                    })()}`} />
                  </div>

                  <div className="chat-item-details">
                    <div className="chat-item-header">
                      <span className="chat-item-name">{s.partner.displayName}</span>
                      <span className="chat-item-time">
                        {s.lastMessage?.timestamp?.toDate ? new Date(s.lastMessage.timestamp.toDate()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                      </span>
                    </div>
                    <div className="chat-item-sub">
                      {isTyping ? (
                        <span className="chat-item-message typing">typing...</span>
                      ) : (
                        <span className="chat-item-message">{s.decryptedLastMessage || 'Secure connection established'}</span>
                      )}
                      
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        {isPinned && (
                          <Pin size={12} style={{ color: 'var(--primary)', transform: 'rotate(45deg)' }} />
                        )}
                        {s.unreadCount > 0 && (
                          <span className="badge-unread">{s.unreadCount}</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Settings Modal */}
      {showSettings && (
        <div className="modal-overlay" onClick={() => setShowSettings(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()} style={{ width: '480px', maxHeight: '85vh', overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
            <h3 className="modal-title">Customize Profile</h3>
            
            {settingsError && (
              <div style={{
                color: 'var(--danger)',
                fontSize: '12px',
                backgroundColor: 'rgba(239, 68, 68, 0.08)',
                padding: '10px 14px',
                borderRadius: 'var(--radius-sm)',
                borderLeft: '3px solid var(--danger)',
                marginBottom: '12px'
              }}>
                {settingsError}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', flexGrow: 1 }}>
              {/* Profile Avatar Upload */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '16px', backgroundColor: 'var(--bg-card)', padding: '12px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color-solid)' }}>
                <div className="user-avatar" style={{ width: '64px', height: '64px', border: '2px solid var(--primary-glow)' }}>
                  {renderAvatar(newAvatarSvg)}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <label className="btn-secondary" style={{ padding: '6px 12px', fontSize: '12px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span>Upload Photo</span>
                      <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleAvatarFileUpload} />
                    </label>
                    <button type="button" className="btn-secondary" style={{ padding: '6px 12px', fontSize: '12px' }} onClick={generateRandomAvatar}>
                      Roll Avatar
                    </button>
                  </div>
                  <span style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>Supports PNG, JPEG, WebP, or SVG</span>
                </div>
              </div>

              {/* Username Input */}
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Username</label>
                <div style={{ position: 'relative' }}>
                  <span style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-secondary)', fontSize: '14px', fontWeight: 500 }}>@</span>
                  <input
                    type="text"
                    className="form-input"
                    value={newUsername}
                    onChange={e => setNewUsername(e.target.value)}
                    style={{ paddingLeft: '28px' }}
                    placeholder="username"
                  />
                </div>
              </div>

              {/* Display Name Input */}
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Display Name</label>
                <input
                  type="text"
                  className="form-input"
                  value={newDisplayName}
                  onChange={e => setNewDisplayName(e.target.value)}
                  placeholder="Your Display Name"
                />
              </div>

              {/* Bio TextArea */}
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Bio / Status Message</label>
                <textarea
                  className="form-input"
                  value={newBio}
                  onChange={e => setNewBio(e.target.value)}
                  placeholder="Hey there! I am using CopyThat..."
                  style={{ minHeight: '60px', fontFamily: 'inherit', resize: 'vertical' }}
                  maxLength={100}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', fontSize: '10px', color: 'var(--text-secondary)' }}>
                  {newBio.length}/100
                </div>
              </div>

              {/* Privacy Settings Section */}
              <div style={{ borderTop: '1px solid var(--border-color-solid)', paddingTop: '12px' }}>
                <h4 style={{ fontSize: '13px', fontWeight: 600, color: 'var(--primary)', marginBottom: '8px' }}>Privacy Controls</h4>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '12px', fontWeight: 500 }}>Last Seen visibility</span>
                    <select 
                      className="form-input" 
                      value={lastSeenPrivacy} 
                      onChange={e => setLastSeenPrivacy(e.target.value as any)}
                      style={{ width: '130px', padding: '4px 8px', fontSize: '12px', height: '32px' }}
                    >
                      <option value="everyone">Everyone</option>
                      <option value="contacts">Contacts Only</option>
                      <option value="nobody">Nobody</option>
                    </select>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '12px', fontWeight: 500 }}>Profile Photo visibility</span>
                    <select 
                      className="form-input" 
                      value={profilePhotoPrivacy} 
                      onChange={e => setProfilePhotoPrivacy(e.target.value as any)}
                      style={{ width: '130px', padding: '4px 8px', fontSize: '12px', height: '32px' }}
                    >
                      <option value="everyone">Everyone</option>
                      <option value="contacts">Contacts Only</option>
                      <option value="nobody">Nobody</option>
                    </select>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '12px', fontWeight: 500 }}>Bio message visibility</span>
                    <select 
                      className="form-input" 
                      value={bioPrivacy} 
                      onChange={e => setBioPrivacy(e.target.value as any)}
                      style={{ width: '130px', padding: '4px 8px', fontSize: '12px', height: '32px' }}
                    >
                      <option value="everyone">Everyone</option>
                      <option value="contacts">Contacts Only</option>
                      <option value="nobody">Nobody</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Blocked Users Section */}
              <div style={{ borderTop: '1px solid var(--border-color-solid)', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <h4 style={{ fontSize: '13px', fontWeight: 600, color: 'var(--danger)', marginBottom: '4px' }}>Blocked Contacts</h4>
                
                <div style={{ 
                  maxHeight: '100px', 
                  overflowY: 'auto', 
                  border: '1px solid var(--border-color-solid)',
                  borderRadius: 'var(--radius-md)',
                  padding: '6px',
                  backgroundColor: 'var(--bg-card)'
                }}>
                  {blockedUsersProfiles.length === 0 ? (
                    <div style={{ padding: '8px', textAlign: 'center', fontSize: '11px', color: 'var(--text-secondary)' }}>
                      No blocked users.
                    </div>
                  ) : (
                    blockedUsersProfiles.map(blocked => (
                      <div key={blocked.uid} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 8px', borderBottom: '1px solid var(--border-color-solid)' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <div className="user-avatar" style={{ width: '24px', height: '24px' }}>
                            {renderAvatar(blocked.avatarUrl)}
                          </div>
                          <div style={{ display: 'flex', flexDirection: 'column' }}>
                            <span style={{ fontSize: '11px', fontWeight: 600 }}>{blocked.displayName}</span>
                            <span style={{ fontSize: '9px', color: 'var(--text-secondary)' }}>@{blocked.username}</span>
                          </div>
                        </div>
                        <button 
                          className="btn-secondary" 
                          style={{ padding: '2px 8px', fontSize: '10px', height: '22px', display: 'flex', alignItems: 'center', backgroundColor: 'rgba(239, 68, 68, 0.08)', color: 'var(--danger)' }}
                          onClick={() => toggleBlockUser(blocked.uid, false)}
                        >
                          Unblock
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Active Sessions Section */}
              <div style={{ borderTop: '1px solid var(--border-color-solid)', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <h4 style={{ fontSize: '13px', fontWeight: 600, color: 'var(--primary)', marginBottom: '4px' }}>Active Sessions & Devices</h4>
                
                <div style={{ 
                  maxHeight: '130px', 
                  overflowY: 'auto', 
                  border: '1px solid var(--border-color-solid)',
                  borderRadius: 'var(--radius-md)',
                  padding: '6px',
                  backgroundColor: 'var(--bg-card)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px'
                }}>
                  {activeSessions.length === 0 ? (
                    <div style={{ padding: '8px', textAlign: 'center', fontSize: '11px', color: 'var(--text-secondary)' }}>
                      No active sessions.
                    </div>
                  ) : (
                    activeSessions.map(session => {
                      const isCurrent = session.sessionId === sessionStorage.getItem('copythat_session_id');
                      let deviceName = 'Web Session';
                      const ua = session.userAgent || '';
                      if (ua.includes('Chrome')) deviceName = 'Chrome Browser';
                      else if (ua.includes('Safari') && !ua.includes('Chrome')) deviceName = 'Safari Browser';
                      else if (ua.includes('Firefox')) deviceName = 'Firefox Browser';
                      else if (ua.includes('Edge')) deviceName = 'Edge Browser';
                      
                      let osName = 'Unknown OS';
                      if (ua.includes('Macintosh')) osName = 'macOS';
                      else if (ua.includes('Windows')) osName = 'Windows';
                      else if (ua.includes('Android')) osName = 'Android';
                      else if (ua.includes('iPhone') || ua.includes('iPad')) osName = 'iOS';
                      
                      return (
                        <div key={session.sessionId} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 8px', borderBottom: '1px solid var(--border-color-solid)', borderRadius: 'var(--radius-sm)', backgroundColor: isCurrent ? 'rgba(59, 130, 246, 0.04)' : 'transparent' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                            <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <span>{deviceName} ({osName})</span>
                              {isCurrent && <span style={{ fontSize: '9px', backgroundColor: 'var(--primary-glow)', color: 'var(--primary)', padding: '1px 5px', borderRadius: 'var(--radius-full)', fontWeight: 700 }}>This Device</span>}
                            </span>
                            <span style={{ fontSize: '9px', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '280px' }}>
                              Last Active: {session.lastActive?.toDate ? new Date(session.lastActive.toDate()).toLocaleString() : 'Just now'}
                            </span>
                          </div>
                          {!isCurrent && (
                            <button 
                              className="btn-secondary" 
                              style={{ padding: '2px 8px', fontSize: '10px', height: '22px', display: 'flex', alignItems: 'center', backgroundColor: 'rgba(239, 68, 68, 0.08)', color: 'var(--danger)', border: 'none', cursor: 'pointer' }}
                              onClick={() => revokeSession(session.sessionId)}
                            >
                              Terminate
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="modal-actions" style={{ borderTop: '1px solid var(--border-color-solid)', paddingTop: '12px', marginTop: '12px' }}>
                <button className="btn-secondary" onClick={() => setShowSettings(false)} disabled={savingSettings}>Cancel</button>
                <button className="btn-primary" style={{ width: 'auto', padding: '10px 20px', display: 'flex', alignItems: 'center', gap: '6px' }} onClick={handleSaveProfile} disabled={savingSettings}>
                  {savingSettings ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <span>Save Changes</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Status Modal */}
      {showStatusModal && (
        <div className="modal-overlay" onClick={() => {
          setStatusText('');
          setStatusImage(null);
          setStatusPrivacy('all');
          setSelectedPrivacyUids(new Set());
          setShowStatusModal(false);
        }}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <h3 className="modal-title">Post New Status</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginTop: '16px' }}>
              
              {statusImage ? (
                <div style={{ position: 'relative', width: '100%', height: '140px', borderRadius: 'var(--radius-md)', overflow: 'hidden', border: '1px solid var(--border-color-solid)' }}>
                  {statusImage.startsWith('data:video/') ? (
                    <video src={statusImage} style={{ width: '100%', height: '100%', objectFit: 'cover' }} muted />
                  ) : (
                    <img src={statusImage} alt="Status preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  )}
                  <button 
                    className="btn-icon" 
                    style={{ position: 'absolute', top: '8px', right: '8px', backgroundColor: 'rgba(0,0,0,0.5)', color: 'white', width: '28px', height: '28px' }}
                    onClick={() => setStatusImage(null)}
                  >
                    <X size={14} />
                  </button>
                </div>
              ) : (
                <div className="form-group">
                  <label className="form-label">Status Message</label>
                  <textarea
                    className="form-input"
                    placeholder="What's on your mind?..."
                    style={{ minHeight: '80px', fontFamily: 'inherit', resize: 'vertical' }}
                    value={statusText}
                    onChange={e => setStatusText(e.target.value)}
                  />
                </div>
              )}

              <div style={{ display: 'flex', gap: '10px' }}>
                <label className="btn-secondary" style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', flexGrow: 1, justifyContent: 'center' }}>
                  <ImageIcon size={16} />
                  <span>{statusImage ? 'Change File' : 'Add Image/Video'}</span>
                  <input type="file" accept="image/*,video/*" style={{ display: 'none' }} onChange={handleImageUpload} />
                </label>
              </div>

              {/* Status Privacy Picker */}
              <div className="form-group">
                <label className="form-label">Privacy Settings</label>
                <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
                  <button 
                    type="button" 
                    className="btn-secondary"
                    style={{ flexGrow: 1, fontSize: '12px', padding: '6px 10px', backgroundColor: statusPrivacy === 'all' ? 'var(--primary-glow)' : '', border: statusPrivacy === 'all' ? '1px solid var(--primary)' : '' }}
                    onClick={() => setStatusPrivacy('all')}
                  >
                    All Contacts
                  </button>
                  <button 
                    type="button" 
                    className="btn-secondary"
                    style={{ flexGrow: 1, fontSize: '12px', padding: '6px 10px', backgroundColor: statusPrivacy === 'selected' ? 'var(--primary-glow)' : '', border: statusPrivacy === 'selected' ? '1px solid var(--primary)' : '' }}
                    onClick={() => setStatusPrivacy('selected')}
                  >
                    Select Contacts
                  </button>
                  <button 
                    type="button" 
                    className="btn-secondary"
                    style={{ flexGrow: 1, fontSize: '12px', padding: '6px 10px', backgroundColor: statusPrivacy === 'private' ? 'var(--primary-glow)' : '', border: statusPrivacy === 'private' ? '1px solid var(--primary)' : '' }}
                    onClick={() => setStatusPrivacy('private')}
                  >
                    Only Me
                  </button>
                </div>
              </div>

              {statusPrivacy === 'selected' && (
                <div className="form-group">
                  <label className="form-label" style={{ marginBottom: '8px' }}>Select Viewers</label>
                  <div style={{ 
                    maxHeight: '120px', 
                    overflowY: 'auto', 
                    display: 'flex', 
                    flexDirection: 'column', 
                    gap: '6px',
                    padding: '6px',
                    border: '1px solid var(--border-color-solid)',
                    borderRadius: 'var(--radius-md)'
                  }}>
                    {sessions.filter(s => s.partner.username !== 'Group').length === 0 ? (
                      <div style={{ padding: '8px', textAlign: 'center', fontSize: '11px', color: 'var(--text-muted)' }}>
                        No contacts available.
                      </div>
                    ) : (
                      sessions.filter(s => s.partner.username !== 'Group').map(s => {
                        const isSelected = selectedPrivacyUids.has(s.partner.uid);
                        return (
                          <div 
                            key={s.partner.uid} 
                            style={{ 
                              display: 'flex', 
                              alignItems: 'center', 
                              justifyContent: 'space-between',
                              padding: '6px 10px',
                              cursor: 'pointer',
                              backgroundColor: isSelected ? 'var(--primary-glow)' : 'transparent',
                              borderRadius: 'var(--radius-sm)'
                            }}
                            onClick={() => {
                              setSelectedPrivacyUids(prev => {
                                const next = new Set(prev);
                                if (next.has(s.partner.uid)) {
                                  next.delete(s.partner.uid);
                                } else {
                                  next.add(s.partner.uid);
                                }
                                return next;
                              });
                            }}
                          >
                            <span style={{ fontSize: '12px', fontWeight: 600 }}>{s.partner.displayName}</span>
                            <input type="checkbox" checked={isSelected} onChange={() => {}} style={{ accentColor: 'var(--primary)' }} />
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              <div className="modal-actions">
                <button className="btn-secondary" onClick={() => {
                  setStatusText('');
                  setStatusImage(null);
                  setStatusPrivacy('all');
                  setSelectedPrivacyUids(new Set());
                  setShowStatusModal(false);
                }} disabled={postingStatus}>Cancel</button>
                
                <button 
                  className="btn-primary" 
                  style={{ width: 'auto', padding: '10px 20px' }} 
                  onClick={postStatus}
                  disabled={postingStatus || (!statusText && !statusImage) || (statusPrivacy === 'selected' && selectedPrivacyUids.size === 0)}
                >
                  <Send size={14} style={{ marginRight: '6px' }} />
                  <span>{postingStatus ? 'Encrypting...' : 'Share Status'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Group Modal */}
      {showGroupModal && (
        <div className="modal-overlay" onClick={() => {
          setGroupName('');
          setSelectedMembers(new Set());
          setShowGroupModal(false);
        }}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <h3 className="modal-title">Create Group Chat</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginTop: '16px' }}>
              <div className="form-group">
                <label className="form-label">Group Name</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Enter group name..."
                  value={groupName}
                  onChange={e => setGroupName(e.target.value)}
                  disabled={creatingGroup}
                />
              </div>

              <div className="form-group">
                <label className="form-label" style={{ marginBottom: '8px' }}>Select Members</label>
                <div style={{ 
                  maxHeight: '200px', 
                  overflowY: 'auto', 
                  display: 'flex', 
                  flexDirection: 'column', 
                  gap: '8px',
                  padding: '6px',
                  border: '1px solid var(--border-color-solid)',
                  borderRadius: 'var(--radius-md)'
                }}>
                  {sessions.filter(s => s.partner.username !== 'Group').length === 0 ? (
                    <div style={{ padding: '16px', textAlign: 'center', fontSize: '13px', color: 'var(--text-muted)' }}>
                      No contacts available. Start a chat first!
                    </div>
                  ) : (
                    sessions.filter(s => s.partner.username !== 'Group').map(s => {
                      const isSelected = selectedMembers.has(s.partner.uid);
                      return (
                        <div 
                          key={s.partner.uid} 
                          style={{ 
                            display: 'flex', 
                            alignItems: 'center', 
                            justifyContent: 'space-between',
                            padding: '8px 12px',
                            borderRadius: 'var(--radius-sm)',
                            cursor: 'pointer',
                            backgroundColor: isSelected ? 'var(--primary-glow)' : 'transparent',
                            transition: 'background-color 0.2s'
                          }}
                          onClick={() => toggleMemberSelection(s.partner.uid)}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <div className="user-avatar" style={{ width: '28px', height: '28px' }}>
                              {renderAvatar(s.partner.avatarUrl)}
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column' }}>
                              <span style={{ fontSize: '13px', fontWeight: 600 }}>{s.partner.displayName}</span>
                              <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>@{s.partner.username}</span>
                            </div>
                          </div>
                          <input 
                            type="checkbox" 
                            checked={isSelected}
                            onChange={() => {}} // handled by parent onClick
                            style={{ accentColor: 'var(--primary)', cursor: 'pointer' }}
                          />
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="modal-actions">
                <button className="btn-secondary" onClick={() => {
                  setGroupName('');
                  setSelectedMembers(new Set());
                  setShowGroupModal(false);
                }} disabled={creatingGroup}>Cancel</button>
                <button 
                  className="btn-primary" 
                  style={{ width: 'auto', padding: '10px 20px' }} 
                  onClick={handleCreateGroup}
                  disabled={creatingGroup || !groupName.trim() || selectedMembers.size === 0}
                >
                  {creatingGroup ? (
                    <>
                      <Loader2 size={14} className="animate-spin" style={{ marginRight: '6px' }} />
                      <span>Creating...</span>
                    </>
                  ) : (
                    <span>Create Group</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* New Chat Modal */}
      {showNewChatModal && (
        <div className="modal-overlay" onClick={() => {
          setNewChatSearchQuery('');
          setNewChatSearchResults([]);
          setShowNewChatModal(false);
        }}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <h3 className="modal-title">New Secure Chat</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginTop: '16px' }}>
              <div className="form-group">
                <label className="form-label">Search by Username</label>
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  {newChatSearchLoading ? (
                    <Loader2 size={16} className="search-icon animate-spin" style={{ position: 'absolute', left: '14px', color: 'var(--primary)' }} />
                  ) : (
                    <Search size={16} style={{ position: 'absolute', left: '14px', color: 'var(--text-muted)' }} />
                  )}
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Enter username (e.g. bob)..."
                    style={{ paddingLeft: '40px' }}
                    value={newChatSearchQuery}
                    onChange={e => setNewChatSearchQuery(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                    autoFocus
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label" style={{ marginBottom: '8px' }}>Matching Users</label>
                <div style={{ 
                  maxHeight: '200px', 
                  overflowY: 'auto', 
                  display: 'flex', 
                  flexDirection: 'column', 
                  gap: '8px',
                  padding: '6px',
                  border: '1px solid var(--border-color-solid)',
                  borderRadius: 'var(--radius-md)'
                }}>
                  {newChatSearchLoading ? (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '24px', fontSize: '13px', color: 'var(--text-secondary)' }}>
                      <Loader2 size={14} className="animate-spin" />
                      <span>Searching live...</span>
                    </div>
                  ) : newChatSearchQuery.trim() === '' ? (
                    <div style={{ padding: '16px', textAlign: 'center', fontSize: '13px', color: 'var(--text-muted)' }}>
                      Type a username to search
                    </div>
                  ) : newChatSearchResults.length === 0 ? (
                    <div style={{ padding: '16px', textAlign: 'center', fontSize: '13px', color: 'var(--text-muted)' }}>
                      No users found.
                    </div>
                  ) : (
                    newChatSearchResults.map(p => {
                      const amIBlocked = p.blockedUsers?.includes(userProfile?.uid || '') || false;
                      const isPartnerBlocked = userProfile?.blockedUsers?.includes(p.uid) || false;
                      const isContact = sessions.some(s => s.partner.uid === p.uid);
                      const shouldHidePhoto = amIBlocked || isPartnerBlocked || p.profilePhotoPrivacy === 'nobody' || (p.profilePhotoPrivacy === 'contacts' && !isContact);
                      const displayAvatarUrl = shouldHidePhoto 
                        ? `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><rect width="100" height="100" fill="%2394a3b8" opacity="0.15"/><text x="50" y="55" font-family="'Inter', sans-serif" font-weight="bold" font-size="36" fill="%2394a3b8" text-anchor="middle">?</text></svg>`
                        : p.avatarUrl;
                      return (
                        <div 
                          key={p.uid} 
                          style={{ 
                            display: 'flex', 
                            alignItems: 'center', 
                            gap: '10px',
                            padding: '8px 12px',
                            borderRadius: 'var(--radius-sm)',
                            cursor: 'pointer',
                            transition: 'background-color 0.2s',
                            backgroundColor: 'rgba(255,255,255,0.02)'
                          }}
                          onClick={async () => {
                            await startChat(p);
                            setNewChatSearchQuery('');
                            setNewChatSearchResults([]);
                            setShowNewChatModal(false);
                          }}
                        >
                          <div className="user-avatar" style={{ width: '32px', height: '32px' }}>
                            {renderAvatar(displayAvatarUrl)}
                          </div>
                          <div style={{ display: 'flex', flexDirection: 'column', flexGrow: 1 }}>
                            <span style={{ fontSize: '13px', fontWeight: 600 }}>{p.displayName}</span>
                            <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>@{p.username}</span>
                          </div>
                          <button 
                            className="btn-primary" 
                            style={{ width: 'auto', padding: '6px 12px', fontSize: '12px' }}
                          >
                            Chat
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="modal-actions">
                <button className="btn-secondary" onClick={() => {
                  setNewChatSearchQuery('');
                  setNewChatSearchResults([]);
                  setShowNewChatModal(false);
                }}>Close</button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* FAB Menu */}
      <div style={{ position: 'absolute', bottom: '20px', right: '20px', zIndex: 10 }}>
        {showFabMenu && (
          <div 
            style={{ 
              position: 'absolute', 
              bottom: '60px', 
              right: 0, 
              backgroundColor: 'var(--bg-card)', 
              borderRadius: 'var(--radius-md)', 
              boxShadow: '0 4px 16px rgba(0,0,0,0.15)', 
              border: '1px solid var(--border-color-solid)',
              padding: '8px 0',
              minWidth: '155px',
              display: 'flex',
              flexDirection: 'column',
              zIndex: 11
            }}
          >
            <button 
              style={{ padding: '10px 16px', background: 'none', border: 'none', textAlign: 'left', fontSize: '13px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--text-primary)', transition: 'background-color 0.2s' }}
              onClick={() => {
                setShowFabMenu(false);
                setShowNewChatModal(true);
              }}
            >
              <MessageSquare size={14} style={{ color: 'var(--primary)' }} />
              <span style={{ fontWeight: 500 }}>New Chat</span>
            </button>
            <button 
              style={{ padding: '10px 16px', background: 'none', border: 'none', textAlign: 'left', fontSize: '13px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--text-primary)', transition: 'background-color 0.2s' }}
              onClick={() => {
                setShowFabMenu(false);
                setShowGroupModal(true);
              }}
            >
              <Plus size={14} style={{ color: 'var(--success)' }} />
              <span style={{ fontWeight: 500 }}>New Group</span>
            </button>
          </div>
        )}
        
        <button 
          className="fab-new-chat" 
          onClick={() => setShowFabMenu(!showFabMenu)}
          style={{
            width: '52px',
            height: '52px',
            borderRadius: '50%',
            backgroundColor: 'var(--primary)',
            color: 'white',
            border: 'none',
            boxShadow: '0 4px 12px rgba(59, 130, 246, 0.4)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            transform: showFabMenu ? 'rotate(45deg)' : 'none',
            transition: 'transform 0.2s, background-color 0.2s'
          }}
          title="New Chat / Group"
        >
          <Plus size={24} />
        </button>
      </div>
    </div>
  );
}
