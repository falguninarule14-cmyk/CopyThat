import { useState, useEffect, useRef } from 'react';
import { db } from '../firebase';
import { 
  ref, 
  onValue, 
  off, 
  set, 
  update, 
  remove, 
  push, 
  get, 
  onChildAdded 
} from 'firebase/database';
import { 
  Phone, 
  Video, 
  PhoneOff, 
  Mic, 
  MicOff, 
  VideoOff, 
  User
} from 'lucide-react';

interface CallManagerProps {
  userProfile: any;
}

const iceServers = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' }
  ]
};

export function CallManager({ userProfile }: CallManagerProps) {
  const [activeCall, setActiveCall] = useState<any | null>(null);
  const [callStatus, setCallStatus] = useState<'ringing' | 'connected' | 'ended' | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [partnerProfile, setPartnerProfile] = useState<any | null>(null);

  // Mute & Video control states
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);

  // Refs for WebRTC and streams
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);

  // Keep track of active listeners to unsubscribe
  const callListenerRef = useRef<any | null>(null);
  const callerCandidatesListenerRef = useRef<any | null>(null);
  const receiverCandidatesListenerRef = useRef<any | null>(null);

  // 1. Listen globally for incoming call notifications
  useEffect(() => {
    if (!userProfile) return;

    const incomingCallRef = ref(db, `user_calls/${userProfile.uid}/incoming`);
    const unsubscribe = onValue(incomingCallRef, async (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        // Fetch caller profile details
        const callerSnap = await get(ref(db, `users/${data.callerId}`));
        if (callerSnap.exists()) {
          setPartnerProfile(callerSnap.val());
        }
        setActiveCall({
          chatId: data.chatId,
          type: data.type,
          callerId: data.callerId,
          receiverId: userProfile.uid,
          isIncoming: true
        });
        setCallStatus('ringing');
      } else {
        // If the incoming notification is cleared by caller hanging up
        if (activeCall?.isIncoming) {
          cleanupCall();
        }
      }
    });

    return () => {
      unsubscribe();
    };
  }, [userProfile, activeCall?.isIncoming]);

  // 2. Listen to active call node when call starts (both caller and receiver)
  useEffect(() => {
    if (!activeCall?.chatId) return;

    const activeCallRef = ref(db, `calls/${activeCall.chatId}`);
    callListenerRef.current = onValue(activeCallRef, async (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        setCallStatus(data.status);

        // Fetch partner details if we haven't already
        if (!partnerProfile) {
          const partnerId = data.callerId === userProfile.uid ? data.receiverId : data.callerId;
          const partnerSnap = await get(ref(db, `users/${partnerId}`));
          if (partnerSnap.exists()) {
            setPartnerProfile(partnerSnap.val());
          }
        }

        // Handle WebRTC actions based on call status
        if (data.status === 'ringing' && data.callerId === userProfile.uid) {
          // Outgoing call - Setup WebRTC as caller
          if (!peerConnectionRef.current) {
            setupOutgoingCall(activeCall.chatId, activeCall.type);
          }
        }

        if (data.status === 'connected') {
          // If receiver accepted call, they start WebRTC answer process.
          // Caller will receive the answer here.
          if (data.answer && peerConnectionRef.current && peerConnectionRef.current.signalingState === 'have-local-offer') {
            try {
              await peerConnectionRef.current.setRemoteDescription(new RTCSessionDescription(data.answer));
            } catch (err) {
              console.error("Failed to set remote description answer:", err);
            }
          }
        }

        if (data.status === 'ended') {
          cleanupCall();
        }
      } else {
        // Call node removed in DB
        cleanupCall();
      }
    });

    return () => {
      if (callListenerRef.current) {
        off(ref(db, `calls/${activeCall.chatId}`), 'value', callListenerRef.current);
      }
    };
  }, [activeCall?.chatId, partnerProfile, userProfile]);

  // Handle incoming media stream mounting for HTML elements
  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
  }, [remoteStream]);

  // Helper to acquire local camera/mic stream
  const acquireLocalMedia = async (type: 'voice' | 'video') => {
    try {
      const constraints = {
        audio: true,
        video: type === 'video'
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      localStreamRef.current = stream;
      setLocalStream(stream);
      return stream;
    } catch (err) {
      console.error("Media acquisition failed:", err);
      alert("Failed to access camera/microphone. Please check device permissions.");
      handleHangUp();
      throw err;
    }
  };

  // Setup Outgoing Call (Caller)
  const setupOutgoingCall = async (chatId: string, type: 'voice' | 'video') => {
    try {
      const stream = await acquireLocalMedia(type);
      
      const pc = new RTCPeerConnection(iceServers);
      peerConnectionRef.current = pc;

      // Add local tracks to peer connection
      stream.getTracks().forEach(track => {
        pc.addTrack(track, stream);
      });

      // Stream remote tracks
      const remoteMedStream = new MediaStream();
      pc.ontrack = (event) => {
        event.streams[0].getTracks().forEach(track => {
          remoteMedStream.addTrack(track);
        });
        setRemoteStream(remoteMedStream);
      };

      // Collect ICE candidates and write to Firebase
      pc.onicecandidate = (event) => {
        if (event.candidate) {
          const candRef = ref(db, `calls/${chatId}/callerCandidates`);
          push(candRef, event.candidate.toJSON());
        }
      };

      // Create WebRTC Offer
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      // Save Offer in DB
      await update(ref(db, `calls/${chatId}`), {
        offer: {
          type: offer.type,
          sdp: offer.sdp
        }
      });

      // Listen for ICE candidates from receiver
      const receiverCandRef = ref(db, `calls/${chatId}/receiverCandidates`);
      receiverCandidatesListenerRef.current = onChildAdded(receiverCandRef, (snapshot) => {
        const candidate = snapshot.val();
        if (pc.remoteDescription) {
          pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(err => {
            console.error("Error adding receiver candidate:", err);
          });
        }
      });

    } catch (err) {
      console.error("Failed to setup WebRTC caller connection:", err);
      cleanupCall();
    }
  };

  // Accept Call (Receiver)
  const handleAcceptCall = async () => {
    if (!activeCall) return;
    setCallStatus('connected');

    try {
      const stream = await acquireLocalMedia(activeCall.type);
      
      // Update call status to connected in RTDB
      await update(ref(db, `calls/${activeCall.chatId}`), { status: 'connected' });

      // Fetch the call details to get the caller's offer
      const callSnap = await get(ref(db, `calls/${activeCall.chatId}`));
      if (!callSnap.exists()) throw new Error("Call data does not exist");
      const callData = callSnap.val();

      const pc = new RTCPeerConnection(iceServers);
      peerConnectionRef.current = pc;

      // Add local tracks
      stream.getTracks().forEach(track => {
        pc.addTrack(track, stream);
      });

      // Stream remote tracks
      const remoteMedStream = new MediaStream();
      pc.ontrack = (event) => {
        event.streams[0].getTracks().forEach(track => {
          remoteMedStream.addTrack(track);
        });
        setRemoteStream(remoteMedStream);
      };

      // Collect ICE candidates and write to receiverCandidates in DB
      pc.onicecandidate = (event) => {
        if (event.candidate) {
          const candRef = ref(db, `calls/${activeCall.chatId}/receiverCandidates`);
          push(candRef, event.candidate.toJSON());
        }
      };

      // Set remote description (caller's offer)
      await pc.setRemoteDescription(new RTCSessionDescription(callData.offer));

      // Create WebRTC Answer
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      // Write answer to RTDB calls node
      await update(ref(db, `calls/${activeCall.chatId}`), {
        answer: {
          type: answer.type,
          sdp: answer.sdp
        }
      });

      // Clear the incoming call alert on receiver's user_calls node
      await remove(ref(db, `user_calls/${userProfile.uid}/incoming`));

      // Listen for caller ICE candidates from DB
      const callerCandRef = ref(db, `calls/${activeCall.chatId}/callerCandidates`);
      callerCandidatesListenerRef.current = onChildAdded(callerCandRef, (snapshot) => {
        const candidate = snapshot.val();
        pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(err => {
          console.error("Error adding caller candidate:", err);
        });
      });

    } catch (err) {
      console.error("Accepting call failed:", err);
      cleanupCall();
    }
  };

  // Reject / Decline call
  const handleDeclineCall = async () => {
    if (!activeCall) return;
    try {
      await remove(ref(db, `user_calls/${userProfile.uid}/incoming`));
      await update(ref(db, `calls/${activeCall.chatId}`), { status: 'ended' });
    } catch (err) {
      console.error("Decline call failed:", err);
    }
    cleanupCall();
  };

  // Hang Up Call
  const handleHangUp = async () => {
    if (!activeCall) return;
    try {
      await update(ref(db, `calls/${activeCall.chatId}`), { status: 'ended' });
      await remove(ref(db, `user_calls/${partnerProfile?.uid || ''}/incoming`));
    } catch (e) {
      console.error("Hang up update failed:", e);
    }
    cleanupCall();
  };

  // Mute microphone
  const toggleMute = () => {
    if (localStreamRef.current) {
      const audioTrack = localStreamRef.current.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.enabled = !audioTrack.enabled;
        setIsMuted(!audioTrack.enabled);
      }
    }
  };

  // Toggle video camera
  const toggleCamera = () => {
    if (localStreamRef.current) {
      const videoTrack = localStreamRef.current.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.enabled = !videoTrack.enabled;
        setIsCameraOff(!videoTrack.enabled);
      }
    }
  };

  // Cleanup local state, streams, and WebRTC objects
  const cleanupCall = () => {
    // Stop local stream tracks
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(track => track.stop());
      localStreamRef.current = null;
    }
    setLocalStream(null);
    setRemoteStream(null);

    // Close and nullify RTCPeerConnection
    if (peerConnectionRef.current) {
      peerConnectionRef.current.close();
      peerConnectionRef.current = null;
    }

    // Unsubscribe listeners
    if (callerCandidatesListenerRef.current) {
      off(ref(db, `calls/${activeCall?.chatId}/callerCandidates`), 'child_added', callerCandidatesListenerRef.current);
      callerCandidatesListenerRef.current = null;
    }
    if (receiverCandidatesListenerRef.current) {
      off(ref(db, `calls/${activeCall?.chatId}/receiverCandidates`), 'child_added', receiverCandidatesListenerRef.current);
      receiverCandidatesListenerRef.current = null;
    }
    if (callListenerRef.current && activeCall?.chatId) {
      off(ref(db, `calls/${activeCall.chatId}`), 'value', callListenerRef.current);
      callListenerRef.current = null;
    }

    // Reset caller/receiver states
    setActiveCall(null);
    setCallStatus(null);
    setPartnerProfile(null);
    setIsMuted(false);
    setIsCameraOff(false);
  };

  // Listen globally to clear outgoing caller nodes if user page crashes or closed
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (activeCall?.chatId) {
        set(ref(db, `calls/${activeCall.chatId}/status`), 'ended');
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [activeCall]);

  // If no active call, render nothing
  if (!activeCall) return null;

  return (
    <div className="call-overlay">
      <div className="call-container">
        
        {/* State 1: Outgoing Ringing Screen */}
        {callStatus === 'ringing' && !activeCall.isIncoming && (
          <div className="call-layout outgoing-calling">
            <div className="pulse-avatar-wrapper">
              <div className="pulse-ring animation-delay-1" />
              <div className="pulse-ring animation-delay-2" />
              {partnerProfile?.avatarUrl ? (
                <div 
                  className="calling-avatar" 
                  dangerouslySetInnerHTML={{ 
                    __html: partnerProfile.avatarUrl.includes(';base64,')
                      ? decodeURIComponent(escape(atob(partnerProfile.avatarUrl.substring(partnerProfile.avatarUrl.indexOf(';base64,') + 8))))
                      : decodeURIComponent(partnerProfile.avatarUrl.substring(partnerProfile.avatarUrl.indexOf(',') + 1)).replace(/%23/g, '#')
                  }} 
                />
              ) : (
                <div className="calling-avatar fallback"><User size={48} /></div>
              )}
            </div>
            <h3 className="calling-title">{partnerProfile?.displayName || 'User'}</h3>
            <p className="calling-subtitle">Ringing @{partnerProfile?.username || 'user'}...</p>
            <p style={{ textTransform: 'capitalize', fontSize: '12px', opacity: 0.6, marginTop: '4px' }}>
              E2EE {activeCall.type} Call
            </p>

            <div className="call-controls">
              <button className="btn-call hangup" onClick={handleHangUp} title="Cancel Call">
                <PhoneOff size={24} />
              </button>
            </div>
          </div>
        )}

        {/* State 2: Incoming Ringing Screen */}
        {callStatus === 'ringing' && activeCall.isIncoming && (
          <div className="call-layout incoming-ringing">
            <div className="pulse-avatar-wrapper">
              <div className="pulse-ring animation-delay-1" />
              <div className="pulse-ring animation-delay-2" />
              {partnerProfile?.avatarUrl ? (
                <div 
                  className="calling-avatar" 
                  dangerouslySetInnerHTML={{ 
                    __html: partnerProfile.avatarUrl.includes(';base64,')
                      ? decodeURIComponent(escape(atob(partnerProfile.avatarUrl.substring(partnerProfile.avatarUrl.indexOf(';base64,') + 8))))
                      : decodeURIComponent(partnerProfile.avatarUrl.substring(partnerProfile.avatarUrl.indexOf(',') + 1)).replace(/%23/g, '#')
                  }} 
                />
              ) : (
                <div className="calling-avatar fallback"><User size={48} /></div>
              )}
            </div>
            <h3 className="calling-title">{partnerProfile?.displayName || 'User'}</h3>
            <p className="calling-subtitle">Incoming {activeCall.type} call...</p>

            <div className="call-controls ringing-actions">
              <button className="btn-call decline" onClick={handleDeclineCall} title="Decline Call">
                <PhoneOff size={24} />
              </button>
              <button className="btn-call accept" onClick={handleAcceptCall} title="Accept Call">
                <Phone size={24} />
              </button>
            </div>
          </div>
        )}

        {/* State 3: Active Video Call Screen */}
        {callStatus === 'connected' && activeCall.type === 'video' && (
          <div className="call-layout active-video-call">
            <div className="video-grid">
              
              {/* Remote stream (main background) */}
              <div className="video-wrapper remote-video-wrapper">
                {remoteStream ? (
                  <video ref={remoteVideoRef} autoPlay playsInline className="video-element" />
                ) : (
                  <div className="video-placeholder">
                    <div className="pulse-ring animation-delay-1" style={{ width: '120px', height: '120px' }} />
                    <span style={{ fontSize: '13px', opacity: 0.6 }}>Connecting remote video...</span>
                  </div>
                )}
              </div>

              {/* Local stream (picture-in-picture) */}
              <div className="video-wrapper local-video-wrapper">
                {isCameraOff ? (
                  <div className="local-video-placeholder">
                    <VideoOff size={16} />
                  </div>
                ) : (
                  <video ref={localVideoRef} autoPlay muted playsInline className="video-element local" />
                )}
              </div>

            </div>

            <div className="video-call-overlay-details">
              <h4 style={{ margin: 0, fontWeight: 600 }}>{partnerProfile?.displayName}</h4>
              <span style={{ fontSize: '12px', opacity: 0.6 }}>E2EE Secure connection</span>
            </div>

            <div className="call-controls active-controls">
              <button className={`btn-call control ${isMuted ? 'muted' : ''}`} onClick={toggleMute} title={isMuted ? "Unmute Mic" : "Mute Mic"}>
                {isMuted ? <MicOff size={20} /> : <Mic size={20} />}
              </button>
              <button className="btn-call hangup" onClick={handleHangUp} title="End Call">
                <PhoneOff size={24} />
              </button>
              <button className={`btn-call control ${isCameraOff ? 'camera-off' : ''}`} onClick={toggleCamera} title={isCameraOff ? "Turn Camera On" : "Turn Camera Off"}>
                {isCameraOff ? <VideoOff size={20} /> : <Video size={20} />}
              </button>
            </div>
          </div>
        )}

        {/* State 4: Active Voice Call Screen */}
        {callStatus === 'connected' && activeCall.type === 'voice' && (
          <div className="call-layout active-voice-call">
            <div className="pulse-avatar-wrapper voice-active">
              <div className="pulse-ring animation-delay-1" />
              <div className="pulse-ring animation-delay-2" />
              <div className="pulse-ring animation-delay-3" />
              {partnerProfile?.avatarUrl ? (
                <div 
                  className="calling-avatar voice" 
                  dangerouslySetInnerHTML={{ 
                    __html: partnerProfile.avatarUrl.includes(';base64,')
                      ? decodeURIComponent(escape(atob(partnerProfile.avatarUrl.substring(partnerProfile.avatarUrl.indexOf(';base64,') + 8))))
                      : decodeURIComponent(partnerProfile.avatarUrl.substring(partnerProfile.avatarUrl.indexOf(',') + 1)).replace(/%23/g, '#')
                  }} 
                />
              ) : (
                <div className="calling-avatar fallback voice"><User size={48} /></div>
              )}
            </div>
            <h3 className="calling-title">{partnerProfile?.displayName || 'User'}</h3>
            <p className="calling-subtitle">Active E2EE Voice Call</p>

            {/* Audio element for playing remote stream */}
            {remoteStream && (
              <audio 
                ref={(audioEl) => {
                  if (audioEl && audioEl.srcObject !== remoteStream) {
                    audioEl.srcObject = remoteStream;
                  }
                }} 
                autoPlay 
              />
            )}

            <div className="call-controls active-controls">
              <button className={`btn-call control ${isMuted ? 'muted' : ''}`} onClick={toggleMute} title={isMuted ? "Unmute Mic" : "Mute Mic"}>
                {isMuted ? <MicOff size={20} /> : <Mic size={20} />}
              </button>
              <button className="btn-call hangup" onClick={handleHangUp} title="End Call">
                <PhoneOff size={24} />
              </button>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
