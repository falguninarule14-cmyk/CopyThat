import React, { useState, useEffect } from 'react';
import { X, ChevronLeft, ChevronRight, Eye } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { db } from '../firebase';
import { ref, set, get, serverTimestamp } from 'firebase/database';

export interface DecryptedStatus {
  id: string;
  userId: string;
  creatorUsername: string;
  mediaType: 'text' | 'image' | 'video';
  content: string; // Decrypted content
  createdAt: any;
  avatarUrl?: string;
  viewers?: string[];
}

interface StatusViewerProps {
  statuses: DecryptedStatus[];
  onClose: () => void;
}

export function StatusViewer({ statuses, onClose }: StatusViewerProps) {
  const { userProfile } = useAuth();
  const [activeIndex, setActiveIndex] = useState(0);
  const [progress, setProgress] = useState(0);

  // Viewer list for creator
  const [showViewerList, setShowViewerList] = useState(false);
  const [viewerNames, setViewerNames] = useState<string[]>([]);
  const [loadingViewers, setLoadingViewers] = useState(false);

  // Swipe navigation states
  const [touchStart, setTouchStart] = useState<number | null>(null);
  const [touchEnd, setTouchEnd] = useState<number | null>(null);
  const minSwipeDistance = 50;

  const activeStatus = statuses[activeIndex];

  // 1. Mark status as viewed in RTDB
  useEffect(() => {
    if (!userProfile || !activeStatus) return;

    const isMine = activeStatus.userId === userProfile.uid;
    const hasViewed = activeStatus.viewers?.includes(userProfile.uid);

    if (!isMine && !hasViewed) {
      const viewerRef = ref(db, `statuses/${activeStatus.id}/viewers/${userProfile.uid}`);
      set(viewerRef, serverTimestamp()).catch(err => {
        console.error("Failed to mark status as viewed:", err);
      });
    }
  }, [activeIndex, activeStatus, userProfile]);

  // 2. Fetch usernames for status viewers (for creator only)
  useEffect(() => {
    if (!activeStatus || !userProfile || activeStatus.userId !== userProfile.uid) {
      setViewerNames([]);
      return;
    }

    const fetchViewerNames = async () => {
      setLoadingViewers(true);
      const names: string[] = [];
      const viewersList = activeStatus.viewers || [];
      
      for (const uid of viewersList) {
        try {
          const userSnap = await get(ref(db, `users/${uid}`));
          if (userSnap.exists()) {
            const uData = userSnap.val();
            names.push(`@${uData.username} (${uData.displayName})`);
          }
        } catch (e) {
          console.error("Failed to fetch viewer profile", uid, e);
        }
      }
      setViewerNames(names);
      setLoadingViewers(false);
    };

    if (showViewerList) {
      fetchViewerNames();
    }
  }, [activeIndex, activeStatus?.id, activeStatus?.viewers, showViewerList, userProfile]);

  // 3. Auto-advance timer (paused if viewer sheet is open)
  useEffect(() => {
    if (showViewerList) return;

    setProgress(0);
    const interval = setInterval(() => {
      setProgress(prev => {
        if (prev >= 100) {
          if (activeIndex < statuses.length - 1) {
            setActiveIndex(curr => curr + 1);
            return 0;
          } else {
            onClose();
            return 100;
          }
        }
        return prev + 1; // Increment progress
      });
    }, 45); // 4.5 seconds per slide

    return () => clearInterval(interval);
  }, [activeIndex, statuses.length, onClose, showViewerList]);

  const handlePrev = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setShowViewerList(false);
    if (activeIndex > 0) {
      setActiveIndex(curr => curr - 1);
    }
  };

  const handleNext = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setShowViewerList(false);
    if (activeIndex < statuses.length - 1) {
      setActiveIndex(curr => curr + 1);
    } else {
      onClose();
    }
  };

  // 4. Swipe handlers
  const onTouchStart = (e: React.TouchEvent) => {
    setTouchEnd(null);
    setTouchStart(e.targetTouches[0].clientX);
  };

  const onTouchMove = (e: React.TouchEvent) => {
    setTouchEnd(e.targetTouches[0].clientX);
  };

  const onTouchEnd = () => {
    if (!touchStart || !touchEnd) return;
    const distance = touchStart - touchEnd;
    const isLeftSwipe = distance > minSwipeDistance;
    const isRightSwipe = distance < -minSwipeDistance;

    if (isLeftSwipe) {
      handleNext();
    }
    if (isRightSwipe) {
      handlePrev();
    }
  };

  if (!activeStatus) return null;

  return (
    <div className="status-viewer-overlay" onClick={onClose}>
      <div 
        className="status-viewer-card" 
        onClick={e => e.stopPropagation()}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
      >
        {/* Progress Bars */}
        <div className="status-viewer-progress-bar">
          {statuses.map((_, idx) => (
            <div key={idx} className="status-progress-track">
              <div 
                className="status-progress-fill" 
                style={{ 
                  width: idx === activeIndex 
                    ? `${progress}%` 
                    : idx < activeIndex ? '100%' : '0%',
                  transition: idx === activeIndex ? 'none' : 'width 0.1s linear'
                }}
              />
            </div>
          ))}
        </div>

        {/* Header */}
        <div className="status-viewer-header">
          <div className="status-viewer-user">
            <div className="status-viewer-avatar" style={{ overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--bg-bubble-other)' }}>
              {activeStatus.avatarUrl ? (
                (() => {
                  try {
                    let svgMarkup = '';
                    if (activeStatus.avatarUrl.includes(';base64,')) {
                      const base64Part = activeStatus.avatarUrl.substring(activeStatus.avatarUrl.indexOf(';base64,') + 8);
                      svgMarkup = decodeURIComponent(escape(atob(base64Part)));
                    } else {
                      let raw = activeStatus.avatarUrl;
                      if (raw.includes(',')) {
                        raw = raw.substring(raw.indexOf(',') + 1);
                      }
                      svgMarkup = decodeURIComponent(raw);
                    }
                    svgMarkup = svgMarkup.replace(/%23/g, '#');
                    return <div dangerouslySetInnerHTML={{ __html: svgMarkup }} style={{ width: '100%', height: '100%' }} />;
                  } catch (e) {
                    console.warn("Failed to decode status avatar SVG inline:", e);
                    return <img src={activeStatus.avatarUrl} alt={activeStatus.creatorUsername} style={{ width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover' }} />;
                  }
                })()
              ) : (
                <div style={{ fontWeight: 'bold', fontSize: '12px' }}>{activeStatus.creatorUsername.substring(0, 2).toUpperCase()}</div>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span className="status-viewer-username">@{activeStatus.creatorUsername}</span>
              <span style={{ fontSize: '10px', opacity: 0.8 }}>
                {activeStatus.createdAt?.toDate ? new Date(activeStatus.createdAt.toDate()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Just now'}
              </span>
            </div>
          </div>
          <button className="status-viewer-close" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        {/* Content Area */}
        <div className="status-viewer-content">
          {activeStatus.mediaType === 'video' ? (
            <div style={{ display: 'flex', width: '100%', height: '100%', justifyContent: 'center', alignItems: 'center' }}>
              <video 
                src={activeStatus.content} 
                className="status-viewer-image" 
                autoPlay 
                loop 
                muted 
                playsInline 
                style={{ maxHeight: '80vh', objectFit: 'contain' }}
              />
            </div>
          ) : activeStatus.mediaType === 'image' ? (
            <div style={{ display: 'flex', width: '100%', height: '100%', justifyContent: 'center', alignItems: 'center' }}>
              <img 
                src={activeStatus.content} 
                alt="Encrypted Status" 
                className="status-viewer-image" 
              />
            </div>
          ) : (
            <div style={{ padding: '0 20px', wordBreak: 'break-word', fontWeight: 500, fontSize: '18px', textAlign: 'center' }}>
              {activeStatus.content}
            </div>
          )}
        </div>

        {/* Navigation Arrows */}
        {activeIndex > 0 && (
          <button 
            onClick={handlePrev} 
            className="btn-icon" 
            style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', backgroundColor: 'rgba(255,255,255,0.1)', color: 'white' }}
          >
            <ChevronLeft size={24} />
          </button>
        )}
        
        <button 
          onClick={handleNext} 
          className="btn-icon" 
          style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', backgroundColor: 'rgba(255,255,255,0.1)', color: 'white' }}
        >
          <ChevronRight size={24} />
        </button>

        {/* Viewer indicator for creator */}
        {activeStatus.userId === userProfile?.uid && (
          <div style={{ position: 'absolute', bottom: '20px', left: '50%', transform: 'translateX(-50%)', zIndex: 10 }}>
            <button 
              onClick={(e) => {
                e.stopPropagation();
                setShowViewerList(!showViewerList);
              }}
              style={{ 
                display: 'flex', 
                alignItems: 'center', 
                gap: '6px', 
                backgroundColor: 'rgba(0,0,0,0.65)', 
                color: 'white', 
                border: 'none', 
                borderRadius: '20px', 
                padding: '8px 16px', 
                cursor: 'pointer',
                fontSize: '12px',
                backdropFilter: 'blur(4px)',
                boxShadow: '0 2px 8px rgba(0,0,0,0.2)'
              }}
            >
              <Eye size={14} />
              <span>{activeStatus.viewers?.length || 0} views</span>
            </button>
          </div>
        )}

        {/* Bottom Sheet for viewers list */}
        {showViewerList && activeStatus.userId === userProfile?.uid && (
          <div 
            onClick={(e) => e.stopPropagation()} 
            style={{ 
              position: 'absolute', 
              bottom: 0, 
              left: 0, 
              right: 0, 
              backgroundColor: 'var(--bg-card)', 
              color: 'var(--text-primary)',
              borderTopLeftRadius: 'var(--radius-lg)', 
              borderTopRightRadius: 'var(--radius-lg)', 
              padding: '16px', 
              maxHeight: '220px', 
              overflowY: 'auto', 
              boxShadow: '0 -4px 20px rgba(0,0,0,0.15)',
              zIndex: 20
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', borderBottom: '1px solid var(--border-color-solid)', paddingBottom: '6px' }}>
              <span style={{ fontWeight: 600, fontSize: '13px' }}>Viewed by</span>
              <button 
                onClick={() => setShowViewerList(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '12px' }}
              >
                Close
              </button>
            </div>
            
            {loadingViewers ? (
              <div style={{ textAlign: 'center', fontSize: '12px', color: 'var(--text-secondary)', padding: '12px' }}>
                Loading viewers...
              </div>
            ) : viewerNames.length === 0 ? (
              <div style={{ textAlign: 'center', fontSize: '12px', color: 'var(--text-muted)', padding: '12px' }}>
                No views yet.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {viewerNames.map((name, i) => (
                  <div key={i} style={{ fontSize: '12px', borderBottom: '1px solid var(--border-color-light)', paddingBottom: '4px' }}>
                    {name}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
