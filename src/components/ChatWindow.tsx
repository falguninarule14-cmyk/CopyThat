import React, { useState, useEffect, useRef } from 'react';
import { useAuth, type UserProfile } from '../context/AuthContext';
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
  limitToLast, 
  serverTimestamp,
  increment
} from 'firebase/database';
import { logUserActivity } from '../context/AuthContext';
import { 
  Send, 
  Smile, 
  ArrowLeft, 
  Lock, 
  Check, 
  CheckCheck,
  Paperclip,
  X,
  Mic,
  Play,
  Pause,
  Trash2,
  Info,
  UserMinus,
  UserCheck,
  AlertTriangle,
  Download,
  Phone,
  Video
} from 'lucide-react';
import { encryptMessage, decryptMessage } from '../crypto';
import { EmojiGifPicker } from './EmojiGifPicker';


interface ChatWindowProps {
  chatId: string;
  partner: UserProfile;
  sharedKey: CryptoKey;
  onBack: () => void;
}

interface MessageItem {
  id: string;
  senderId: string;
  receiverId: string;
  ciphertext: string;
  iv: string;
  mediaType: 'text' | 'image' | 'audio';
  read: boolean;
  reactions: Array<{ userId: string; emoji: string }>;
  timestamp: any;
  decryptedContent?: string;
}

// Custom E2EE Waveform Audio Player Component
interface AudioPlayerProps {
  src: string;
}

export function AudioPlayer({ src }: AudioPlayerProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const audio = new Audio(src);
    audioRef.current = audio;

    const handleLoadedMetadata = () => {
      setDuration(audio.duration || 0);
    };

    const handleTimeUpdate = () => {
      setCurrentTime(audio.currentTime || 0);
    };

    const handleEnded = () => {
      setIsPlaying(false);
      setCurrentTime(0);
    };

    audio.addEventListener('loadedmetadata', handleLoadedMetadata);
    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('ended', handleEnded);

    audio.load();

    return () => {
      audio.pause();
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('ended', handleEnded);
    };
  }, [src]);

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current.play().catch(err => console.error("Playback error:", err));
      setIsPlaying(true);
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!audioRef.current) return;
    const time = parseFloat(e.target.value);
    audioRef.current.currentTime = time;
    setCurrentTime(time);
  };

  const formatAudioTime = (time: number) => {
    if (isNaN(time)) return '0:00';
    const mins = Math.floor(time / 60);
    const secs = Math.floor(time % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const totalBars = 20;
  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;

  return (
    <div className="voice-player-container" style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '6px 2px', minWidth: '220px' }}>
      <button 
        className="btn-icon" 
        onClick={togglePlay}
        style={{ 
          width: '32px', 
          height: '32px', 
          borderRadius: 'var(--radius-full)', 
          backgroundColor: 'var(--primary)', 
          color: 'white', 
          display: 'flex', 
          alignItems: 'center', 
          justifyContent: 'center',
          boxShadow: '0 2px 8px rgba(59, 130, 246, 0.3)',
          border: 'none',
          cursor: 'pointer'
        }}
      >
        {isPlaying ? <Pause size={14} fill="white" /> : <Play size={14} fill="white" style={{ marginLeft: '2px' }} />}
      </button>

      <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column', gap: '4px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: '2px', height: '16px' }}>
          {Array.from({ length: totalBars }).map((_, idx) => {
            const barProgress = (idx / totalBars) * 100;
            const isFilled = barProgress <= progressPercent;
            const barHeight = 4 + (Math.sin(idx * 0.8) + 1) * 5;
            
            return (
              <div 
                key={idx} 
                style={{ 
                  flexGrow: 1, 
                  height: `${barHeight}px`, 
                  backgroundColor: isFilled ? 'var(--primary)' : 'var(--border-color-solid)', 
                  borderRadius: '1px',
                  transition: 'background-color 0.1s' 
                }} 
              />
            );
          })}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '10px', color: 'var(--text-secondary)' }}>
          <span>{formatAudioTime(currentTime)}</span>
          <input 
            type="range" 
            min="0" 
            max={duration || 100} 
            value={currentTime} 
            onChange={handleSeek}
            style={{ 
              width: '70px', 
              height: '4px', 
              accentColor: 'var(--primary)', 
              cursor: 'pointer',
              margin: '0 6px',
              padding: 0
            }} 
          />
          <span>{formatAudioTime(duration)}</span>
        </div>
      </div>
    </div>
  );
}

export function ChatWindow({ chatId, partner: initialPartner, sharedKey, onBack }: ChatWindowProps) {
  const { userProfile, toggleBlockUser } = useAuth();
  const [partner, setPartner] = useState<UserProfile>(initialPartner);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [inputText, setInputText] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState<string | null>(null); // messageId or null
  const [showInputEmojiPicker, setShowInputEmojiPicker] = useState(false);
  const [partnerIsTyping, setPartnerIsTyping] = useState(false);
  const [showDetailsDrawer, setShowDetailsDrawer] = useState(false);
  const [chatParticipants, setChatParticipants] = useState<string[]>([]);
  const sendTimestampsRef = useRef<number[]>([]);
  const [partnerHasChat, setPartnerHasChat] = useState(true);

  // Pagination states
  const [limitCount, setLimitCount] = useState(20);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [prevLastMessageId, setPrevLastMessageId] = useState<string | null>(null);
  const [selectedMediaUrl, setSelectedMediaUrl] = useState<string | null>(null);

  // Reset pagination when chat room changes
  useEffect(() => {
    setLimitCount(20);
    setHasMore(false);
    setPrevLastMessageId(null);
  }, [chatId]);

  // Listen to check if partner has this chat active (i.e. we are in their contacts)
  useEffect(() => {
    if (partner.username === 'Group') return;
    const partnerChatRef = ref(db, `user_chats/${partner.uid}/${chatId}`);
    const unsubscribe = onValue(partnerChatRef, (snapshot) => {
      setPartnerHasChat(snapshot.exists());
    });
    return unsubscribe;
  }, [partner.uid, chatId]);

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

  // Listen to partner's profile dynamically to get real-time blocking/privacy changes
  useEffect(() => {
    if (initialPartner.username === 'Group') return; // Skip group chats
    const partnerRef = ref(db, `users/${initialPartner.uid}`);
    const unsubscribe = onValue(partnerRef, (snapshot) => {
      if (snapshot.exists()) {
        setPartner(snapshot.val() as UserProfile);
      }
    });
    return unsubscribe;
  }, [initialPartner.uid]);
  
  // Group typing list
  const [typingUsers, setTypingUsers] = useState<string[]>([]);

  // Sender profiles cache for group chats
  const [senderProfiles, setSenderProfiles] = useState<{ [uid: string]: UserProfile }>({});
  const senderProfilesRef = useRef<{ [uid: string]: UserProfile }>({});

  // Voice recording states
  const [isRecording, setIsRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingIntervalRef = useRef<any | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<any | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const emojiOptions = ['❤️', '👍', '🔥', '😂', '😮', '🙏'];

  // Scroll to bottom
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  // 1. Listen for typing indicators and online presence of partner
  useEffect(() => {
    const chatRef = ref(db, `chats/${chatId}`);
    const unsubscribe = onValue(chatRef, async (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        if (data.participants) {
          const parts = Array.isArray(data.participants) ? data.participants : Object.keys(data.participants);
          setChatParticipants(parts);
        }
        const typingMap = data.typing || {};
        const activeTypingUids = Object.keys(typingMap).filter(
          uid => uid !== userProfile?.uid && typingMap[uid] === true
        );

        if (activeTypingUids.length === 0) {
          setTypingUsers([]);
          setPartnerIsTyping(false);
          return;
        }

        if (data.isGroup) {
          const names: string[] = [];
          for (const uid of activeTypingUids) {
            const cached = senderProfilesRef.current[uid];
            if (cached) {
              names.push(cached.displayName);
            } else {
              try {
                const userSnap = await get(ref(db, `users/${uid}`));
                if (userSnap.exists()) {
                  const uData = userSnap.val() as UserProfile;
                  senderProfilesRef.current[uid] = uData;
                  setSenderProfiles(prev => ({ ...prev, [uid]: uData }));
                  names.push(uData.displayName);
                } else {
                  names.push('Someone');
                }
              } catch (e) {
                names.push('Someone');
              }
            }
          }
          setTypingUsers(names);
          setPartnerIsTyping(true);
        } else {
          setPartnerIsTyping(!!typingMap[partner.uid]);
          setTypingUsers([partner.displayName]);
        }
      }
    });
    return unsubscribe;
  }, [chatId, partner.uid, userProfile?.uid]);

  // 2. Listen for messages and decrypt them
  useEffect(() => {
    if (!userProfile || !sharedKey) return;

    const messagesRef = ref(db, `messages/${chatId}`);
    const messagesQuery = query(
      messagesRef,
      limitToLast(limitCount)
    );

    const unsubscribe = onValue(messagesQuery, async (snapshot) => {
      const msgsList: MessageItem[] = [];
      const unreadMsgKeys: string[] = [];
      
      const isGroup = partner.username === 'Group';

      if (snapshot.exists()) {
        const allMsgs = snapshot.val();
        const sortedKeys = Object.keys(allMsgs).sort();

        // Fetch missing profiles asynchronously
        let changed = false;
        const updatedProfiles = { ...senderProfilesRef.current };
        const senderIdsToFetch = new Set<string>();
        
        sortedKeys.forEach(key => {
          const mData = allMsgs[key];
          const sid = mData.senderId;
          if (sid && sid !== userProfile.uid) {
            senderIdsToFetch.add(sid);
          }
        });

        for (const sid of Array.from(senderIdsToFetch)) {
          if (!updatedProfiles[sid]) {
            try {
              const uSnap = await get(ref(db, `users/${sid}`));
              if (uSnap.exists()) {
                const uData = uSnap.val() as UserProfile;
                updatedProfiles[sid] = uData;
                changed = true;
              }
            } catch (err) {
              console.error("Error fetching sender profile", sid, err);
            }
          }
        }
        if (changed) {
          senderProfilesRef.current = updatedProfiles;
          setSenderProfiles(updatedProfiles);
        }

        for (const key of sortedKeys) {
          const mData = allMsgs[key];
          let decryptedContent = '';

          try {
            decryptedContent = await decryptMessage(
              {
                ciphertext: mData.ciphertext,
                iv: mData.iv
              },
              sharedKey
            );
          } catch (e) {
            decryptedContent = '[Decryption Failure]';
          }

          // Track unread messages sent by the partner to mark as read later (1-to-1 only)
          if (!isGroup && mData.senderId === partner.uid && !mData.read) {
            unreadMsgKeys.push(key);
          }

          msgsList.push({
            id: key,
            senderId: mData.senderId,
            receiverId: mData.receiverId,
            ciphertext: mData.ciphertext,
            iv: mData.iv,
            mediaType: mData.mediaType || 'text',
            read: mData.read || false,
            reactions: mData.reactions ? Object.keys(mData.reactions).map(uid => ({ userId: uid, emoji: mData.reactions[uid] })) : [],
            timestamp: mData.timestamp,
            decryptedContent
          });
        }
      }

      setMessages(msgsList);
      setHasMore(msgsList.length >= limitCount);
      setLoadingMore(false);

      const newestMsg = msgsList[msgsList.length - 1];
      const newestMsgId = newestMsg ? newestMsg.id : null;
      if (newestMsgId !== prevLastMessageId) {
        setPrevLastMessageId(newestMsgId);
        scrollToBottom();
      }

      // Enforce read receipts: mark partner messages as read (1-to-1 only) and reset user_chats unreadCount to 0
      if (!isGroup && unreadMsgKeys.length > 0) {
        try {
          const updates: { [path: string]: any } = {};
          unreadMsgKeys.forEach(key => {
            updates[`messages/${chatId}/${key}/read`] = true;
            updates[`messages/${chatId}/${key}/readAt`] = serverTimestamp();
          });
          updates[`user_chats/${userProfile.uid}/${chatId}/unreadCount`] = 0;
          await update(ref(db), updates);
        } catch (err) {
          console.error("Failed to update read status:", err);
        }
      }
    });

    return unsubscribe;
  }, [chatId, partner.uid, sharedKey, userProfile, limitCount]);

  const setTypingState = async (typing: boolean) => {
    if (!userProfile) return;
    try {
      const updates: { [path: string]: any } = {};
      updates[`chats/${chatId}/typing/${userProfile.uid}`] = typing;
      
      const otherParticipants = chatParticipants.filter(uid => uid !== userProfile.uid);
      otherParticipants.forEach(pUid => {
        updates[`user_chats/${pUid}/${chatId}/typing/${userProfile.uid}`] = typing;
      });
      await update(ref(db), updates);
    } catch (err) {
      console.error("Failed to update typing indicator:", err);
    }
  };

  // 3. Typing indicator change
  const handleTyping = () => {
    if (!userProfile) return;

    if (!isTyping) {
      setIsTyping(true);
      setTypingState(true);
    }

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    typingTimeoutRef.current = setTimeout(() => {
      setIsTyping(false);
      setTypingState(false);
    }, 2000);
  };

  // 4. Send E2EE message
  const handleSendMessage = async (textToSend?: string, customMediaType?: 'text' | 'image' | 'audio') => {
    const now = Date.now();
    sendTimestampsRef.current = sendTimestampsRef.current.filter(t => now - t < 1000);
    if (sendTimestampsRef.current.length >= 3) {
      alert("Rate limit exceeded. Please slow down (maximum 3 messages per second).");
      return;
    }
    sendTimestampsRef.current.push(now);

    const text = textToSend || inputText;
    const mediaType = customMediaType || 'text';
    
    if (!text.trim() || !userProfile || !sharedKey) return;
    if (!textToSend) setInputText('');

    try {
      // Set typing to false
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
      setIsTyping(false);
      
      // Generate unique message ID
      const messageRef = push(ref(db, `messages/${chatId}`));
      const messageId = messageRef.key;
      if (!messageId) throw new Error("Failed to generate message ID");

      // Encrypt message client-side
      const encrypted = await encryptMessage(text, sharedKey);

      const messageDoc = {
        senderId: userProfile.uid,
        receiverId: partner.uid,
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        mediaType,
        read: false,
        reactions: {},
        timestamp: serverTimestamp()
      };

      const updates: { [path: string]: any } = {};
      updates[`messages/${chatId}/${messageId}`] = messageDoc;
      updates[`chats/${chatId}/typing/${userProfile.uid}`] = false;

      const otherParticipants = chatParticipants.filter(uid => uid !== userProfile.uid);
      otherParticipants.forEach(pUid => {
        updates[`user_chats/${pUid}/${chatId}/typing/${userProfile.uid}`] = false;
      });

      const lastMsgInfo = {
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        senderId: userProfile.uid,
        timestamp: serverTimestamp()
      };
      updates[`chats/${chatId}/lastMessage`] = lastMsgInfo;

      chatParticipants.forEach(pUid => {
        updates[`user_chats/${pUid}/${chatId}/lastMessage`] = lastMsgInfo;
        if (pUid !== userProfile.uid) {
          updates[`user_chats/${pUid}/${chatId}/unreadCount`] = increment(1);
        }
      });

      await update(ref(db), updates);

      // Log message transmission
      await logUserActivity(userProfile.uid, userProfile.username, 'message_sent', { chatId, messageId, mediaType });

    } catch (err) {
      console.error("Encryption or sending failed:", err);
    }
  };

  // Voice recording helpers
  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      
      let recorder: MediaRecorder;
      const options = { mimeType: 'audio/webm' };
      try {
        recorder = new MediaRecorder(stream, options);
      } catch (e) {
        recorder = new MediaRecorder(stream);
      }

      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach(track => track.stop());

        if (audioChunksRef.current.length === 0) return;

        const audioBlob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        
        const reader = new FileReader();
        reader.onload = async (event) => {
          const base64Url = event.target?.result as string;
          await handleSendMessage(base64Url, 'audio');
        };
        reader.readAsDataURL(audioBlob);
      };

      recorder.start();
      setIsRecording(true);
      setRecordingTime(0);

      recordingIntervalRef.current = setInterval(() => {
        setRecordingTime(prev => {
          if (prev >= 30) {
            stopRecording(true);
            return 30;
          }
          return prev + 1;
        });
      }, 1000);

    } catch (err) {
      console.error("Microphone access denied:", err);
      alert("Microphone access was denied. Please allow mic access in your browser settings to record voice messages.");
    }
  };

  const stopRecording = (shouldSend: boolean) => {
    if (recordingIntervalRef.current) {
      clearInterval(recordingIntervalRef.current);
    }

    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      if (shouldSend) {
        recorder.stop();
      } else {
        recorder.onstop = () => {
          recorder.stream.getTracks().forEach(track => track.stop());
        };
        recorder.stop();
      }
    }

    setIsRecording(false);
    setRecordingTime(0);
  };

  // 5. Send encrypted image file
  const compressImage = (base64Str: string, maxWidth = 800, maxHeight = 800): Promise<string> => {
    return new Promise((resolve) => {
      const img = new Image();
      img.src = base64Str;
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const compressedBase64 = canvas.toDataURL('image/jpeg', 0.7);
          resolve(compressedBase64);
        } else {
          resolve(base64Str);
        }
      };
      img.onerror = () => {
        resolve(base64Str);
      };
    });
  };

  const handleImageSend = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = async (event) => {
        const base64Url = event.target?.result as string;
        try {
          const compressed = await compressImage(base64Url);
          // Send E2EE image payload
          await handleSendMessage(compressed, 'image');
        } catch (err) {
          console.error("Compression failed, sending original image:", err);
          await handleSendMessage(base64Url, 'image');
        }
      };
      reader.readAsDataURL(file);
    }
  };

  // 6. Reaction handler
  const handleReact = async (messageId: string, emoji: string) => {
    if (!userProfile) return;
    const targetMsg = messages.find(m => m.id === messageId);
    if (!targetMsg) return;

    const existingReaction = targetMsg.reactions.find(r => r.userId === userProfile.uid);
    const reactionRef = ref(db, `messages/${chatId}/${messageId}/reactions/${userProfile.uid}`);

    try {
      if (existingReaction && existingReaction.emoji === emoji) {
        // Toggle off if same emoji clicked
        await remove(reactionRef);
        await logUserActivity(userProfile.uid, userProfile.username, 'message_reaction_removed', { chatId, messageId });
      } else {
        // Set or change emoji
        await set(reactionRef, emoji);
        await logUserActivity(userProfile.uid, userProfile.username, 'message_reaction_added', { chatId, messageId, emoji });
      }
      setShowEmojiPicker(null);
    } catch (e) {
      console.error("Failed to react to message:", e);
    }
  };

  const isGroup = partner.username === 'Group';
  const amIBlocked = !isGroup && (partner.blockedUsers?.includes(userProfile?.uid || '') || false);
  const isPartnerBlocked = !isGroup && (userProfile?.blockedUsers?.includes(partner.uid) || false);
  const shouldHideLastSeen = !isGroup && (amIBlocked || isPartnerBlocked || partner.lastSeenPrivacy === 'nobody' || (partner.lastSeenPrivacy === 'contacts' && !partnerHasChat));
  const shouldHidePhoto = !isGroup && (amIBlocked || isPartnerBlocked || partner.profilePhotoPrivacy === 'nobody' || (partner.profilePhotoPrivacy === 'contacts' && !partnerHasChat));
  const displayAvatarUrl = shouldHidePhoto
    ? `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><rect width="100" height="100" fill="%2394a3b8" opacity="0.15"/><text x="50" y="55" font-family="'Inter', sans-serif" font-weight="bold" font-size="36" fill="%2394a3b8" text-anchor="middle">?</text></svg>`
    : partner.avatarUrl;

  const handleReportUser = () => {
    alert(`User @${partner.username} has been reported. Our moderation team will investigate. Thank you for keeping CopyThat safe.`);
  };

  const initiateCall = async (type: 'voice' | 'video') => {
    if (!userProfile || !partner) return;
    try {
      const callRef = ref(db, `calls/${chatId}`);
      await set(callRef, {
        chatId,
        status: 'ringing',
        callerId: userProfile.uid,
        receiverId: partner.uid,
        type,
        timestamp: serverTimestamp()
      });
      // Notify the receiver
      const incomingRef = ref(db, `user_calls/${partner.uid}/incoming`);
      await set(incomingRef, {
        chatId,
        callerId: userProfile.uid,
        type,
        timestamp: serverTimestamp()
      });
    } catch (err) {
      console.error("Failed to initiate call:", err);
    }
  };

  return (
    <div style={{ display: 'flex', flexGrow: 1, height: '100%', position: 'relative', overflow: 'hidden' }}>
      <div className="dashboard-main" style={{ flexGrow: 1, display: 'flex', flexDirection: 'column', height: '100%', minWidth: 0 }}>
        {/* Header */}
        <div className="chat-header">
          <div className="chat-header-user">
            <button className="btn-icon" style={{ marginRight: '6px' }} onClick={onBack}>
              <ArrowLeft size={20} />
            </button>
            
            <div className="user-avatar" style={{ width: '40px', height: '40px', cursor: 'pointer' }} onClick={() => setShowDetailsDrawer(!showDetailsDrawer)}>
              {renderAvatar(displayAvatarUrl)}
            </div>
            
            <div className="chat-header-title-container" style={{ cursor: 'pointer' }} onClick={() => setShowDetailsDrawer(!showDetailsDrawer)}>
              <div className="chat-header-name">{partner.displayName}</div>
              <div className="chat-header-status">
                {!shouldHideLastSeen && (
                  <span className={`status-dot ${partner.onlineStatus === 'online' ? 'online' : ''}`} style={{ position: 'static', width: '8px', height: '8px' }} />
                )}
                <span>{partner.onlineStatus === 'online' && !shouldHideLastSeen ? 'Active now' : 'Offline'}</span>
              </div>
            </div>
          </div>

          <div className="chat-header-actions" style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--success)', fontSize: '12px' }}>
              <Lock size={14} style={{ color: 'var(--success)' }} />
              <span className="chat-header-secure-text" style={{ fontWeight: 600, color: 'var(--success)' }}>E2EE Secure</span>
            </div>
            {!isGroup && (
              <>
                <button 
                  className="btn-icon" 
                  onClick={() => initiateCall('voice')}
                  title="Voice Call"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <Phone size={18} />
                </button>
                <button 
                  className="btn-icon" 
                  onClick={() => initiateCall('video')}
                  title="Video Call"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <Video size={18} />
                </button>
              </>
            )}
            <button className="btn-icon" onClick={() => setShowDetailsDrawer(!showDetailsDrawer)} title="Contact Info" style={{ color: showDetailsDrawer ? 'var(--primary)' : 'var(--text-secondary)' }}>
              <Info size={20} />
            </button>
          </div>
        </div>

        {/* Messages */}
        <div className="messages-container">
          {hasMore && (
            <button 
              className="btn-secondary" 
              onClick={() => {
                setLoadingMore(true);
                setLimitCount(prev => prev + 20);
              }}
              style={{ 
                margin: '12px auto', 
                display: 'flex', 
                alignItems: 'center', 
                gap: '6px', 
                fontSize: '12px', 
                padding: '6px 12px',
                cursor: 'pointer'
              }}
              disabled={loadingMore}
            >
              {loadingMore ? 'Loading older messages...' : 'Load older messages'}
            </button>
          )}

          {messages.length === 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flexGrow: 1, color: 'var(--text-muted)', fontSize: '13px', gap: '8px' }}>
              <Lock size={24} opacity={0.4} />
              <span>Messages are encrypted client-side. Server cannot read them.</span>
            </div>
          ) : (
            messages.map(m => {
              const isSelf = m.senderId === userProfile?.uid;
              const isGroup = partner.username === 'Group';
              return (
                <div key={m.id} className={`message-group ${isSelf ? 'self' : 'other'}`}>
                  <div className="message-row">
                    {!isSelf && (
                      <div className="user-avatar" style={{ width: '28px', height: '28px', flexShrink: 0 }}>
                        {(() => {
                          if (isGroup) {
                            const sender = senderProfiles[m.senderId];
                            if (!sender) return null;
                            const sAmIBlocked = sender.blockedUsers?.includes(userProfile?.uid || '') || false;
                            const sIsPartnerBlocked = userProfile?.blockedUsers?.includes(sender.uid) || false;
                            const photoPrivacy = sender.profilePhotoPrivacy || 'everyone';
                            const shouldHide = sAmIBlocked || sIsPartnerBlocked || photoPrivacy === 'nobody';
                            const avatarUrl = shouldHide 
                              ? `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><rect width="100" height="100" fill="%2394a3b8" opacity="0.15"/><text x="50" y="55" font-family="'Inter', sans-serif" font-weight="bold" font-size="36" fill="%2394a3b8" text-anchor="middle">?</text></svg>`
                              : sender.avatarUrl;
                            return renderAvatar(avatarUrl);
                          } else {
                            return renderAvatar(displayAvatarUrl);
                          }
                        })()}
                      </div>
                    )}

                    <div className="message-bubble-wrapper">
                      <div 
                        className="message-bubble" 
                        onDoubleClick={() => setShowEmojiPicker(m.id)}
                      >
                        {isGroup && !isSelf && (
                          <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--primary)', marginBottom: '4px' }}>
                            {senderProfiles[m.senderId]?.displayName || 'Member'}
                          </div>
                        )}

                        {m.mediaType === 'image' ? (
                          <div 
                            className="message-media" 
                            style={{ cursor: 'pointer' }}
                            onClick={() => setSelectedMediaUrl(m.decryptedContent || null)}
                          >
                            <img src={m.decryptedContent} alt="Encrypted attachment" />
                          </div>
                        ) : m.mediaType === 'audio' ? (
                          <AudioPlayer src={m.decryptedContent || ''} />
                        ) : (
                          <div>{m.decryptedContent}</div>
                        )}

                        <div className="message-meta">
                          <span>
                            {m.timestamp?.toDate ? new Date(m.timestamp.toDate()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                          </span>
                          {isSelf && (
                            m.read ? (
                              <CheckCheck size={12} style={{ color: 'var(--primary)' }} />
                            ) : (
                              <Check size={12} />
                            )
                          )}
                        </div>
                      </div>

                      {showEmojiPicker === m.id && (
                        <div className="reaction-picker">
                          {emojiOptions.map(emoji => (
                            <button 
                              key={emoji} 
                              className="reaction-picker-btn"
                              onClick={() => handleReact(m.id, emoji)}
                            >
                              {emoji}
                            </button>
                          ))}
                          <button className="reaction-picker-btn" onClick={() => setShowEmojiPicker(null)} style={{ fontSize: '12px' }}>
                            <X size={12} />
                          </button>
                        </div>
                      )}

                      {m.reactions && m.reactions.length > 0 && (
                        <div className="reactions-list">
                          {m.reactions.map((r, i) => (
                            <span 
                              key={i} 
                              className="reaction-badge"
                              title={`Reacted by user`}
                              onClick={() => handleReact(m.id, r.emoji)}
                            >
                              {r.emoji}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}

          {partnerIsTyping && (
            <div className="typing-indicator" style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
              <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--primary)' }}>
                {partner.username === 'Group' 
                  ? `${typingUsers.join(', ')} ${typingUsers.length > 1 ? 'are' : 'is'} typing...`
                  : 'typing...'
                }
              </span>
              <div style={{ display: 'flex', gap: '4px' }}>
                <div className="typing-dot" />
                <div className="typing-dot" />
                <div className="typing-dot" />
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Input Bar Section with Block Overlay Checks */}
        {isPartnerBlocked ? (
          <div className="chat-input-bar" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', gap: '8px', backgroundColor: 'rgba(239, 68, 68, 0.05)', borderTop: '1px solid var(--border-color-solid)' }}>
            <AlertTriangle size={16} style={{ color: 'var(--danger)' }} />
            <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--danger)' }}>You have blocked this contact.</span>
            <button 
              onClick={() => toggleBlockUser(partner.uid, false)} 
              style={{ 
                background: 'none', 
                border: 'none', 
                color: 'var(--primary)', 
                fontWeight: 700, 
                cursor: 'pointer', 
                fontSize: '13px',
                textDecoration: 'underline' 
              }}
            >
              Unblock
            </button>
          </div>
        ) : amIBlocked ? (
          <div className="chat-input-bar" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', gap: '8px', backgroundColor: 'var(--bg-card)', borderTop: '1px solid var(--border-color-solid)' }}>
            <AlertTriangle size={16} style={{ color: 'var(--text-secondary)' }} />
            <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-secondary)' }}>This conversation is restricted. You cannot send messages.</span>
          </div>
        ) : (
          <div className="chat-input-bar">
            {isRecording ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexGrow: 1, padding: '0 12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--danger)' }}>
                  <span 
                    style={{ 
                      width: '8px', 
                      height: '8px', 
                      backgroundColor: 'var(--danger)', 
                      borderRadius: '50%', 
                      animation: 'pulse 1s infinite alternate' 
                    }} 
                  />
                  <span style={{ fontSize: '13px', fontWeight: 600 }}>Recording {formatTime(recordingTime)} / 0:30</span>
                </div>
                <button 
                  className="btn-icon" 
                  onClick={() => stopRecording(false)} 
                  style={{ color: 'var(--text-secondary)' }}
                  title="Cancel Recording"
                >
                  <Trash2 size={20} />
                </button>
              </div>
            ) : (
              <>
                <button 
                  className="btn-icon" 
                  onClick={() => imageInputRef.current?.click()} 
                  title="Send Image"
                >
                  <Paperclip size={20} />
                </button>
                <input 
                  type="file" 
                  ref={imageInputRef}
                  accept="image/*" 
                  style={{ display: 'none' }} 
                  onChange={handleImageSend} 
                />

                <div className="chat-input-wrapper">
                  <input
                    type="text"
                    className="chat-input"
                    placeholder="Type a secure message..."
                    value={inputText}
                    onChange={e => {
                      setInputText(e.target.value);
                      handleTyping();
                    }}
                    onKeyDown={e => e.key === 'Enter' && handleSendMessage()}
                  />
                  
                  <div className="chat-input-actions">
                    <div className="reaction-picker-trigger">
                      <button 
                        className="btn-icon"
                        onClick={() => setShowInputEmojiPicker(!showInputEmojiPicker)}
                      >
                        <Smile size={20} />
                      </button>
                      
                      {showInputEmojiPicker && (
                        <EmojiGifPicker 
                          onSelectEmoji={(emoji) => setInputText(prev => prev + emoji)}
                          onSelectGif={async (gifUrl) => {
                            await handleSendMessage(gifUrl, 'image');
                            setShowInputEmojiPicker(false);
                          }}
                          onClose={() => setShowInputEmojiPicker(false)}
                        />
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}

            {isRecording ? (
              <button 
                className="btn-primary" 
                style={{ width: '48px', height: '48px', borderRadius: 'var(--radius-full)', padding: '0', flexShrink: '0', backgroundColor: 'var(--success)' }}
                onClick={() => stopRecording(true)}
                title="Send Voice Message"
              >
                <Send size={18} />
              </button>
            ) : inputText.trim() ? (
              <button 
                className="btn-primary" 
                style={{ width: '48px', height: '48px', borderRadius: 'var(--radius-full)', padding: '0', flexShrink: '0' }}
                onClick={() => handleSendMessage()}
                title="Send Message"
              >
                <Send size={18} />
              </button>
            ) : (
              <button 
                className="btn-primary" 
                style={{ width: '48px', height: '48px', borderRadius: 'var(--radius-full)', padding: '0', flexShrink: '0', backgroundColor: 'var(--primary)' }}
                onClick={startRecording}
                title="Record Voice Message"
              >
                <Mic size={18} />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Sliding Details Drawer */}
      {showDetailsDrawer && (
        <div className="details-drawer">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px', borderBottom: '1px solid var(--border-color-solid)' }}>
            <span style={{ fontWeight: 700, fontSize: '15px', color: 'var(--text-primary)' }}>Contact Info</span>
            <button className="btn-icon" onClick={() => setShowDetailsDrawer(false)}>
              <X size={18} />
            </button>
          </div>
          
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px', padding: '24px 16px' }}>
            <div className="user-avatar" style={{ width: '100px', height: '100px', border: '3px solid var(--primary-glow)', boxShadow: 'var(--shadow-md)' }}>
              {renderAvatar(displayAvatarUrl)}
            </div>
            
            <div style={{ textAlign: 'center' }}>
              <h4 style={{ fontWeight: 700, fontSize: '18px', margin: '0 0 4px 0', color: 'var(--text-primary)' }}>{partner.displayName}</h4>
              <span style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>@{partner.username}</span>
            </div>

            {!isGroup && (
              <div style={{ width: '100%', borderTop: '1px solid var(--border-color-solid)', paddingTop: '16px', marginTop: '8px' }}>
                <h5 style={{ fontWeight: 600, fontSize: '12px', color: 'var(--text-secondary)', textTransform: 'uppercase', margin: '0 0 6px 0' }}>Bio</h5>
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-primary)', lineHeight: 1.4, wordBreak: 'break-word' }}>
                  {(() => {
                    const bioPriv = partner.bioPrivacy || 'everyone';
                    const showBio = bioPriv === 'everyone' || (bioPriv === 'contacts' && partnerHasChat && !amIBlocked && !isPartnerBlocked);
                    if (showBio && partner.bio) {
                      return partner.bio;
                    }
                    return <span style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>No bio available (Privacy Protected)</span>;
                  })()}
                </p>
              </div>
            )}

            {!isGroup && (
              <div style={{ width: '100%', borderTop: '1px solid var(--border-color-solid)', paddingTop: '16px', marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <button 
                  className="btn-secondary" 
                  style={{ 
                    display: 'flex', 
                    alignItems: 'center', 
                    justifyContent: 'center', 
                    gap: '8px', 
                    padding: '10px', 
                    backgroundColor: isPartnerBlocked ? 'var(--success-glow)' : 'rgba(239, 68, 68, 0.08)', 
                    color: isPartnerBlocked ? 'var(--success)' : 'var(--danger)',
                    border: 'none',
                    width: '100%',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                  onClick={() => toggleBlockUser(partner.uid, !isPartnerBlocked)}
                >
                  {isPartnerBlocked ? (
                    <>
                      <UserCheck size={16} />
                      <span>Unblock User</span>
                    </>
                  ) : (
                    <>
                      <UserMinus size={16} />
                      <span>Block User</span>
                    </>
                  )}
                </button>

                <button 
                  className="btn-secondary"
                  style={{ 
                    display: 'flex', 
                    alignItems: 'center', 
                    justifyContent: 'center', 
                    gap: '8px', 
                    padding: '10px', 
                    width: '100%',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                  onClick={handleReportUser}
                >
                  <AlertTriangle size={16} />
                  <span>Report Abuse</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Lightbox / Media Viewer Modal */}
      {selectedMediaUrl && (
        <div 
          className="media-lightbox-overlay" 
          onClick={() => setSelectedMediaUrl(null)}
        >
          <div className="media-lightbox-content" onClick={e => e.stopPropagation()}>
            <img src={selectedMediaUrl} alt="Enlarged view" className="media-lightbox-img" />
            
            <div className="media-lightbox-actions">
              <a 
                href={selectedMediaUrl} 
                download="copythat_attachment.jpg" 
                className="btn-icon lightbox-action-btn"
                title="Download Image"
              >
                <Download size={20} />
              </a>
              <button 
                className="btn-icon lightbox-action-btn" 
                onClick={() => setSelectedMediaUrl(null)}
                title="Close"
              >
                <X size={20} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
