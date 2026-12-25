import { phonePlatform } from './mobile.js';

// MediaSession belongs to the document. The element supplying audio can
// change on every skip, including before its first active metadata event.
export function setupMedia({getAudio,getTrack,timeline,isPaused,toggle,next,previous,seekTo,skipBy}) {
  const session = navigator.mediaSession;
  if (!session) return () => {};
  const actions = {
    play:() => { if (isPaused()) void toggle(); },
    pause:() => { if (!isPaused()) void toggle(); },
    nexttrack:() => next(), previoustrack:previous,
    seekto:({seekTime,fastSeek}) => seekTo(seekTime,fastSeek)
  };
  // On iPhone/iPad relative seeking can displace the track buttons. Leave
  // seeking to the system scrubber there.
  const platform=phonePlatform(navigator.userAgent,navigator.maxTouchPoints);
  // Chromium drops the requested MPRIS offset when dispatching a custom
  // relative action. Its native Linux handler receives the actual interval.
  const nativeSeek=!platform && /Linux/.test(navigator.userAgent);
  if (platform !== 'ios' && !nativeSeek) {
    actions.seekbackward = ({seekOffset}) => skipBy(-(seekOffset || 10));
    actions.seekforward = ({seekOffset}) => skipBy(seekOffset || 10);
  }
  for (const [name,handler] of Object.entries(actions)) {
    try { session.setActionHandler(name,handler); } catch { /* Partial API support. */ }
  }

  let current, status='none', lastPosition=0;
  return function sync(periodic=false) {
    // The OS extrapolates elapsed time. Correct drift occasionally and
    // publish immediately on transport events, without a background timer.
    const now=performance.now();
    if (periodic && now-lastPosition<5000) return;
    const audio=getAudio(), track=getTrack();
    const state=!track ? 'none' : isPaused() || audio.ended ? 'paused' : 'playing';
    if (track !== current) {
      current=track;
      try {
        session.metadata = track ? new MediaMetadata({
          title:track.title, artist:track.artist, album:track.album,
          artwork:track.art ? [{src:track.art}] : []
        }) : null;
      } catch {
        // Don't leave the previous song attached to a new stream.
        try { session.metadata=null; } catch { /* Optional browser integration. */ }
      }
    }
    if (status !== state) {
      try { session.playbackState=state; } catch { /* Read-only in some browsers. */ }
      status=state;
    }
    lastPosition=now;
    if (!session.setPositionState) return;
    const {duration,position}=timeline();
    try {
      if (!track || !duration) session.setPositionState();
      else session.setPositionState({duration,position,playbackRate:audio.playbackRate || 1});
    } catch { /* Some browsers only implement transport controls. */ }
  };
}
