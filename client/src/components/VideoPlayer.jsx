import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Captions,
  Check,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatDuration } from '../utils/format.js';
import { mergeWatchedRanges } from '../utils/course.js';

const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const PLAYBACK_SPEED_KEY = 'lms.video.playbackRate';
const EMPTY_TRACKS = [];

function readSessionPlaybackRate() {
  try {
    const raw = Number(sessionStorage.getItem(PLAYBACK_SPEED_KEY));
    return PLAYBACK_SPEEDS.includes(raw) ? raw : 1;
  } catch {
    return 1;
  }
}

/**
 * Reusable HTML5 player.
 *
 * `src` is always our own API route (/api/videos/:lessonId/stream).
 * The Google Drive URL never reaches this component — the browser only ever
 * requests bytes from our backend, which is what makes seeking work through
 * HTTP Range requests handled server-side.
 *
 * Controls are custom (no `controls` attribute) so there is no browser
 * download button in the overflow menu.
 */
/**
 * A <video> element only reports "it failed", never why. When it does, ask
 * the same URL for its first byte and read the server's JSON error, which
 * names the actual cause (no access, Drive not shared, downloads disabled…).
 * Learners get plain wording; staff (`showDetails`) also see the cause.
 */
async function explainFailure(src, showDetails) {
  const contactSupport = 'Please try again later, or contact support if it keeps happening.';
  let res;
  const controller = new AbortController();
  try {
    res = await fetch(src, {
      credentials: 'include',
      headers: { Range: 'bytes=0-0' },
      signal: controller.signal,
    });
  } catch {
    return { title: 'Could not reach the server.', detail: 'Check your internet connection and reload the page.' };
  }
  if (res.ok) {
    const type = res.headers.get('content-type') || 'unknown';
    controller.abort();
    return {
      title: 'This video file cannot be played in your browser.',
      detail: showDetails ? `The server sent "${type}". Upload the lesson as an MP4 (H.264) file.` : contactSupport,
    };
  }
  let message = '';
  try {
    message = (await res.json())?.error || '';
  } catch {
    /* not JSON */
  }
  if (res.status === 401) return { title: 'Your session has expired.', detail: 'Sign in again to keep watching.' };
  if (res.status === 403 && /access to this course/i.test(message)) {
    return { title: message, detail: 'Enrol in the course, or contact support if you think this is a mistake.' };
  }
  return {
    title: 'This video is not available right now.',
    detail: showDetails && message ? `${message} (HTTP ${res.status})` : contactSupport,
  };
}

/**
 * The spans of the video actually played, as [[start, end], …] in seconds.
 * The browser keeps this list itself (`video.played`), and seeking never adds
 * the part that was skipped — which is what makes watch time honest.
 */
function playedRanges(video) {
  const ranges = [];
  const played = video?.played;
  if (!played) return ranges;
  for (let i = 0; i < played.length; i += 1) ranges.push([played.start(i), played.end(i)]);
  return ranges;
}

/**
 * `onProgress(position, duration, force, watched)` is called on every
 * timeupdate (throttling is the caller's job), with force=true on pause, on
 * end, when the tab is hidden and when the player goes away. `watched` is the
 * played spans above.
 */
export default function VideoPlayer({
  lessonId,
  src,
  poster,
  startAt = 0,
  restartToken = 0,
  requirePlayBeforeSave = false,
  tracks = EMPTY_TRACKS,
  watermark,
  onProgress,
  onEnded,
  showDetails = false,
}) {
  const videoRef = useRef(null);
  const shellRef = useRef(null);
  const speedMenuRef = useRef(null);
  const hideControlsTimer = useRef(null);
  const resumeApplied = useRef(false);
  const seekingInitGuard = useRef(false);
  const isSeekingRef = useRef(false);
  const hasPlayedRef = useRef(false);
  const userSeekedRef = useRef(false);
  const startAtRef = useRef(startAt);
  const requirePlayRef = useRef(requirePlayBeforeSave);
  const sessionRangesRef = useRef([]);
  const activeSegmentRef = useRef(null);
  const lastTickTimeRef = useRef(null);
  const lastTickWallRef = useRef(null);
  const onProgressRef = useRef(onProgress);
  const lessonIdRef = useRef(lessonId);
  const lastRestartTokenRef = useRef(restartToken);

  useEffect(() => {
    onProgressRef.current = onProgress;
  }, [onProgress]);

  useEffect(() => {
    lessonIdRef.current = lessonId;
  }, [lessonId]);

  useEffect(() => {
    startAtRef.current = startAt;
  }, [startAt]);

  useEffect(() => {
    requirePlayRef.current = requirePlayBeforeSave;
  }, [requirePlayBeforeSave]);

  const commitActiveSegment = useCallback(() => {
    const seg = activeSegmentRef.current;
    if (seg && Number.isFinite(seg.start) && Number.isFinite(seg.end) && seg.end > seg.start + 0.05) {
      const merged = mergeWatchedRanges([...sessionRangesRef.current, [seg.start, seg.end]]);
      sessionRangesRef.current = merged.map((r) => [r.start, r.end]);
    }
    activeSegmentRef.current = null;
    lastTickTimeRef.current = null;
    lastTickWallRef.current = null;
  }, []);

  const collectPlayedRanges = useCallback((video) => {
    const raw = playedRanges(video);
    const seg = activeSegmentRef.current;
    const active =
      seg && Number.isFinite(seg.start) && Number.isFinite(seg.end) && seg.end > seg.start + 0.05
        ? [[seg.start, seg.end]]
        : [];
    if (raw.length > 0 || active.length > 0) {
      const merged = mergeWatchedRanges([...sessionRangesRef.current, ...raw, ...active]);
      sessionRangesRef.current = merged.map((r) => [r.start, r.end]);
    }
    return sessionRangesRef.current;
  }, []);

  const canPersistPosition = useCallback((video) => {
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return false;
    if (!resumeApplied.current || seekingInitGuard.current) return false;
    if (requirePlayRef.current && !hasPlayedRef.current) return false;
    if (startAtRef.current > 0 && video.currentTime === 0 && !userSeekedRef.current) return false;
    return true;
  }, []);

  /**
   * Report what was watched and current playback position when the learner switches
   * tab, closes the page, or leaves the lesson, while refusing to save 0:00 before
   * resume completes or attributing late flushes to a newer lesson.
   */
  useEffect(() => {
    const boundLessonId = lessonId;
    const flush = (keepalive = false) => {
      const video = videoRef.current;
      if (!canPersistPosition(video)) return;
      commitActiveSegment();
      const spans = collectPlayedRanges(video);
      const isUntouchedAtResume =
        spans.length === 0 &&
        !hasPlayedRef.current &&
        !userSeekedRef.current &&
        Math.abs(video.currentTime - startAtRef.current) < 0.5;
      if (isUntouchedAtResume) return;

      onProgressRef.current?.(video.currentTime, video.duration, true, spans, {
        keepalive,
        lessonId: boundLessonId,
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush(true);
    };
    const onPageHide = () => flush(true);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      flush(true);
    };
  }, [canPersistPosition, collectPlayedRanges, commitActiveSegment, lessonId, src]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isWaiting, setIsWaiting] = useState(true);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [playbackRate, setPlaybackRate] = useState(readSessionPlaybackRate);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [hasCaptions, setHasCaptions] = useState(false);
  const [captionsEnabled, setCaptionsEnabled] = useState(false);
  const [error, setError] = useState(null);

  const syncCaptionTracks = useCallback((video) => {
    const list = video?.textTracks;
    const count = list ? list.length : 0;
    setHasCaptions(count > 0);
    if (count === 0) {
      setCaptionsEnabled(false);
      return;
    }
    let anyShowing = false;
    for (let i = 0; i < count; i += 1) {
      if (list[i].mode === 'showing') anyShowing = true;
    }
    setCaptionsEnabled(anyShowing);
  }, []);

  // A new lesson means a new stream — reset guards and session buffer while preserving speed.
  useEffect(() => {
    resumeApplied.current = false;
    seekingInitGuard.current = false;
    isSeekingRef.current = false;
    hasPlayedRef.current = false;
    userSeekedRef.current = false;
    sessionRangesRef.current = [];
    activeSegmentRef.current = null;
    lastTickTimeRef.current = null;
    lastTickWallRef.current = null;
    setSpeedOpen(false);
    setHasCaptions(false);
    setCaptionsEnabled(false);
    setError(null);
    setIsWaiting(true);
    setCurrent(0);
    setDuration(0);
  }, [src, lessonId]);

  useEffect(() => {
    const video = videoRef.current;
    const list = video?.textTracks;
    if (!video || !list) return undefined;
    const update = () => syncCaptionTracks(video);
    update();
    list.addEventListener?.('addtrack', update);
    list.addEventListener?.('removetrack', update);
    list.addEventListener?.('change', update);
    return () => {
      list.removeEventListener?.('addtrack', update);
      list.removeEventListener?.('removetrack', update);
      list.removeEventListener?.('change', update);
    };
  }, [syncCaptionTracks, src, tracks]);

  // "Start over" triggered from parent page seeks back to 0:00 and plays from start.
  useEffect(() => {
    if (restartToken === lastRestartTokenRef.current) return;
    lastRestartTokenRef.current = restartToken;
    const video = videoRef.current;
    if (!video) return;

    resumeApplied.current = true;
    seekingInitGuard.current = false;
    isSeekingRef.current = false;
    userSeekedRef.current = true;
    hasPlayedRef.current = true;
    activeSegmentRef.current = null;
    video.currentTime = 0;
    setCurrent(0);
    video.play().catch(() => {});

    if (Number.isFinite(video.duration) && video.duration > 0) {
      onProgressRef.current?.(0, video.duration, true, collectPlayedRanges(video), {
        lessonId: lessonIdRef.current,
        forcePositionZero: true,
      });
    }
  }, [restartToken, collectPlayedRanges]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.defaultPlaybackRate = playbackRate;
    if (video.playbackRate !== playbackRate) {
      video.playbackRate = playbackRate;
    }
  }, [playbackRate, src]);

  useEffect(() => {
    if (!speedOpen) return undefined;
    const onOutside = (event) => {
      if (speedMenuRef.current && !speedMenuRef.current.contains(event.target)) {
        setSpeedOpen(false);
      }
    };
    const onEscape = (event) => {
      if (event.key === 'Escape') setSpeedOpen(false);
    };
    document.addEventListener('pointerdown', onOutside);
    window.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('keydown', onEscape);
    };
  }, [speedOpen]);

  const selectPlaybackRate = useCallback((nextRate) => {
    const valid = PLAYBACK_SPEEDS.includes(nextRate) ? nextRate : 1;
    setPlaybackRate(valid);
    setSpeedOpen(false);
    try {
      sessionStorage.setItem(PLAYBACK_SPEED_KEY, String(valid));
    } catch {
      /* ignore private mode storage errors */
    }
    const video = videoRef.current;
    if (video) {
      video.defaultPlaybackRate = valid;
      video.playbackRate = valid;
    }
  }, []);

  const toggleCaptions = useCallback(() => {
    const video = videoRef.current;
    const list = video?.textTracks;
    if (!list || list.length === 0) return;
    const nextEnabled = !captionsEnabled;
    for (let i = 0; i < list.length; i += 1) {
      if (nextEnabled) {
        list[i].mode = i === 0 ? 'showing' : 'disabled';
      } else {
        list[i].mode = 'disabled';
      }
    }
    setCaptionsEnabled(nextEnabled);
  }, [captionsEnabled]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  }, []);

  const seekBy = useCallback((delta) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration)) return;
    userSeekedRef.current = true;
    video.currentTime = Math.min(Math.max(0, video.currentTime + delta), video.duration);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const shell = shellRef.current;
    if (!shell) return;
    if (document.fullscreenElement) document.exitFullscreen();
    else shell.requestFullscreen?.();
  }, []);

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Keyboard shortcuts, ignored while typing in Notes, Reviews, search, or using browser chords.
  useEffect(() => {
    const onKey = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;

      const keyLower = String(event.key || '').toLowerCase();
      if (event.code === 'Space' || keyLower === 'k') {
        event.preventDefault();
        togglePlay();
      } else if (event.key === 'ArrowRight') seekBy(10);
      else if (event.key === 'ArrowLeft') seekBy(-10);
      else if (keyLower === 'f') toggleFullscreen();
      else if (keyLower === 'c') toggleCaptions();
      else if (keyLower === 'm') {
        const video = videoRef.current;
        if (video) {
          video.muted = !video.muted;
          setMuted(video.muted);
        }
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [seekBy, togglePlay, toggleFullscreen, toggleCaptions]);

  const revealControls = () => {
    setShowControls(true);
    clearTimeout(hideControlsTimer.current);
    hideControlsTimer.current = setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) setShowControls(false);
    }, 2600);
  };

  useEffect(() => () => clearTimeout(hideControlsTimer.current), []);

  const handleLoadedMetadata = (event) => {
    const video = event.currentTarget;
    setDuration(video.duration || 0);
    setIsWaiting(false);
    syncCaptionTracks(video);

    // Apply chosen session playback speed once metadata is ready.
    video.defaultPlaybackRate = playbackRate;
    video.playbackRate = playbackRate;

    // Resume where the student stopped. Works because the backend answers
    // Range requests, so the browser can jump straight to that byte offset.
    if (!resumeApplied.current && startAt > 0 && startAt < video.duration - 5) {
      seekingInitGuard.current = true;
      isSeekingRef.current = true;
      video.currentTime = startAt;
      setCurrent(startAt);
    }
    resumeApplied.current = true;
  };

  const handleTimeUpdate = (event) => {
    const video = event.currentTarget;
    const nowTime = video.currentTime;
    setCurrent(nowTime);

    if (
      !video.paused &&
      !video.seeking &&
      !isSeekingRef.current &&
      !seekingInitGuard.current &&
      Number.isFinite(video.duration) &&
      video.duration > 0
    ) {
      hasPlayedRef.current = true;
      const nowWall = Date.now();
      if (lastTickTimeRef.current === null) {
        lastTickTimeRef.current = nowTime;
        lastTickWallRef.current = nowWall;
      } else {
        const dt = nowTime - lastTickTimeRef.current;
        const wallDtSec = Math.max(0.05, (nowWall - (lastTickWallRef.current || nowWall)) / 1000);
        const rate = Math.max(0.5, Number(video.playbackRate) || 1);
        const maxMediaStep = Math.max(4, wallDtSec * rate * 1.5 + 1.5);
        if (dt > 0 && dt <= maxMediaStep) {
          if (!activeSegmentRef.current) {
            activeSegmentRef.current = { start: lastTickTimeRef.current, end: nowTime };
          } else {
            activeSegmentRef.current.end = nowTime;
          }
        } else if (Math.abs(dt) > 0.05) {
          // Sudden jump without a seek event: commit prior watched segment without bridging the gap.
          commitActiveSegment();
        }
        lastTickTimeRef.current = nowTime;
        lastTickWallRef.current = nowWall;
      }
    }

    if (canPersistPosition(video)) {
      onProgress?.(nowTime, video.duration, false, collectPlayedRanges(video), {
        lessonId: lessonIdRef.current,
      });
    }

    if (video.buffered.length) {
      setBuffered(video.buffered.end(video.buffered.length - 1));
    }
  };

  const handleSeeking = () => {
    commitActiveSegment();
    isSeekingRef.current = true;
  };

  const handleSeeked = (event) => {
    const video = event.currentTarget;
    setCurrent(video.currentTime);
    isSeekingRef.current = false;
    activeSegmentRef.current = null;
    if (seekingInitGuard.current) {
      seekingInitGuard.current = false;
      lastTickTimeRef.current = video.paused ? null : video.currentTime;
      lastTickWallRef.current = video.paused ? null : Date.now();
      return;
    }
    lastTickTimeRef.current = video.paused ? null : video.currentTime;
    lastTickWallRef.current = video.paused ? null : Date.now();
    const spans = collectPlayedRanges(video);
    if (canPersistPosition(video)) {
      onProgress?.(video.currentTime, video.duration, Boolean(video.paused), spans, {
        lessonId: lessonIdRef.current,
        saveOnSeek: true,
      });
    }
  };

  const handleSeek = (event) => {
    const video = videoRef.current;
    if (!video) return;
    userSeekedRef.current = true;
    video.currentTime = Number(event.target.value);
    setCurrent(video.currentTime);
  };

  const handleVolume = (event) => {
    const video = videoRef.current;
    const next = Number(event.target.value);
    setVolume(next);
    setMuted(next === 0);
    if (video) {
      video.volume = next;
      video.muted = next === 0;
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setMuted(video.muted);
  };

  const progressPercent = duration ? (current / duration) * 100 : 0;
  const bufferedPercent = duration ? (buffered / duration) * 100 : 0;

  return (
    <div
      ref={shellRef}
      onMouseMove={revealControls}
      onMouseLeave={() => isPlaying && setShowControls(false)}
      className="group relative aspect-video w-full overflow-hidden rounded-xl bg-black select-none"
    >
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        preload="metadata"
        playsInline
        // Basic protection: no native menu, no download entry, no PiP handoff.
        crossOrigin={/^https?:\/\//i.test(src || '') ? 'use-credentials' : undefined}
        onContextMenu={(e) => e.preventDefault()}
        controlsList="nodownload noplaybackrate noremoteplayback"
        disablePictureInPicture
        disableRemotePlayback
        className="h-full w-full"
        onClick={togglePlay}
        onLoadedMetadata={handleLoadedMetadata}
        onTimeUpdate={handleTimeUpdate}
        onSeeking={handleSeeking}
        onSeeked={handleSeeked}
        onPlay={() => {
          hasPlayedRef.current = true;
          const video = videoRef.current;
          if (video && video.playbackRate !== playbackRate) {
            video.defaultPlaybackRate = playbackRate;
            video.playbackRate = playbackRate;
          }
          if (video && !video.seeking && !isSeekingRef.current) {
            lastTickTimeRef.current = video.currentTime;
            lastTickWallRef.current = Date.now();
          }
          setIsPlaying(true);
          revealControls();
        }}
        onPause={() => {
          setIsPlaying(false);
          setShowControls(true);
          commitActiveSegment();
          const video = videoRef.current;
          if (canPersistPosition(video)) {
            onProgress?.(video?.currentTime ?? 0, video?.duration ?? 0, true, collectPlayedRanges(video), {
              lessonId: lessonIdRef.current,
            });
          }
        }}
        onWaiting={() => {
          setIsWaiting(true);
          commitActiveSegment();
        }}
        onPlaying={() => {
          hasPlayedRef.current = true;
          setIsWaiting(false);
          isSeekingRef.current = false;
          const video = videoRef.current;
          if (video) {
            lastTickTimeRef.current = video.currentTime;
            lastTickWallRef.current = Date.now();
          }
        }}
        onCanPlay={() => setIsWaiting(false)}
        onEnded={() => {
          setIsPlaying(false);
          setShowControls(true);
          // Report the real media duration (the stored `duration` metadata can
          // differ from the file) together with what was actually played —
          // reaching the end by skipping ahead does not complete the lesson.
          const video = videoRef.current;
          if (video?.duration) {
            hasPlayedRef.current = true;
            if (
              lastTickTimeRef.current !== null &&
              !isSeekingRef.current &&
              video.duration - lastTickTimeRef.current > 0 &&
              video.duration - lastTickTimeRef.current <= Math.max(4, (video.playbackRate || 1) * 3)
            ) {
              activeSegmentRef.current = {
                start: activeSegmentRef.current?.start ?? lastTickTimeRef.current,
                end: video.duration,
              };
            }
            commitActiveSegment();
            onProgress?.(video.duration, video.duration, true, collectPlayedRanges(video), {
              lessonId: lessonIdRef.current,
            });
          }
          onEnded?.();
        }}
        onError={() => {
          setError({ title: 'Video could not be loaded.', detail: '' });
          explainFailure(src, showDetails).then((reason) => {
            if (videoRef.current?.currentSrc && reason) setError(reason);
          });
        }}
      >
        {(tracks || []).map((track, idx) => (
          <track
            key={track.src || idx}
            kind={track.kind || 'subtitles'}
            src={track.src}
            srcLang={track.srcLang || 'en'}
            label={track.label || 'English'}
            default={Boolean(track.default)}
          />
        ))}
      </video>

      {/* Watermark — deliberately visible, tied to the signed-in student. */}
      {watermark && (
        <div className="pointer-events-none absolute right-4 top-4 select-none text-right leading-tight">
          <p className="text-sm font-semibold text-white/70 drop-shadow">{watermark.name}</p>
          <p className="text-[11px] uppercase tracking-widest text-white/50 drop-shadow">
            {watermark.label}
          </p>
        </div>
      )}

      {isWaiting && !error && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <Loader2 className="h-10 w-10 animate-spin text-white/80" />
        </div>
      )}

      {!isPlaying && !isWaiting && !error && (
        <button
          onClick={togglePlay}
          className="absolute inset-0 grid place-items-center bg-black/20 transition hover:bg-black/30"
          aria-label="Play"
        >
          <span className="grid h-16 w-16 place-items-center rounded-full bg-white/95 shadow-lg">
            <Play className="ml-1 h-7 w-7 text-ink-900" fill="currentColor" />
          </span>
        </button>
      )}

      {error && (
        <div role="alert" className="absolute inset-0 grid place-items-center bg-ink-900 px-8 text-center">
          <div className="max-w-lg">
            <p className="text-sm font-semibold leading-relaxed text-white">{error.title}</p>
            {error.detail && <p className="mt-2 text-[13px] leading-relaxed text-ink-300">{error.detail}</p>}
          </div>
        </div>
      )}

      {/* Controls */}
      <div
        className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-4 pb-3 pt-10 transition-opacity duration-200 ${
          showControls || !isPlaying || speedOpen ? 'opacity-100' : 'opacity-0'
        }`}
      >
        {/* Seek bar with buffered track underneath */}
        <div className="relative mb-2">
          <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-white/25">
            <div className="h-full bg-white/35" style={{ width: `${bufferedPercent}%` }} />
            <div
              className="absolute inset-y-0 left-0 bg-primary-500"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={duration || 0}
            step="any"
            value={current}
            onChange={handleSeek}
            aria-label="Seek"
            className="player-range relative bg-transparent"
          />
        </div>

        <div className="flex items-center gap-3 text-white">
          <button
            type="button"
            onClick={togglePlay}
            className="rounded p-1 transition hover:text-primary-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400"
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
          </button>
          <button
            type="button"
            onClick={() => seekBy(-10)}
            className="inline-flex items-center gap-1 rounded p-1 transition hover:text-primary-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400"
            aria-label="Skip back 10 seconds"
            title="Back 10s"
          >
            <RotateCcw className="h-[18px] w-[18px]" />
            <span className="hidden text-[10px] font-semibold tabular-nums sm:inline">10s</span>
          </button>
          <button
            type="button"
            onClick={() => seekBy(10)}
            className="inline-flex items-center gap-1 rounded p-1 transition hover:text-primary-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400"
            aria-label="Skip forward 10 seconds"
            title="Forward 10s"
          >
            <RotateCw className="h-[18px] w-[18px]" />
            <span className="hidden text-[10px] font-semibold tabular-nums sm:inline">10s</span>
          </button>

          <div className="group/vol flex items-center gap-2">
            <button
              type="button"
              onClick={toggleMute}
              className="rounded p-1 transition hover:text-primary-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400"
              aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
            >
              {muted || volume === 0 ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={handleVolume}
              aria-label="Volume"
              className="player-range w-0 opacity-0 transition-all duration-200 group-hover/vol:w-20 group-hover/vol:opacity-100 group-focus-within/vol:w-20 group-focus-within/vol:opacity-100"
            />
          </div>

          <span className="text-xs tabular-nums text-white/90">
            {formatDuration(current)} / {formatDuration(duration)}
          </span>

          <div className="ml-auto flex items-center gap-2 sm:gap-2.5">
            {/* Captions (CC) control */}
            <div className="group/cc relative flex items-center">
              <button
                type="button"
                disabled={!hasCaptions}
                aria-disabled={!hasCaptions}
                aria-pressed={hasCaptions ? captionsEnabled : undefined}
                onClick={toggleCaptions}
                title={hasCaptions ? (captionsEnabled ? 'Turn captions off (C)' : 'Turn captions on (C)') : 'No captions available'}
                aria-label={hasCaptions ? (captionsEnabled ? 'Captions on' : 'Captions off') : 'No captions available'}
                className={`inline-flex h-7 touch-manipulation items-center gap-1 rounded-md border px-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 ${
                  !hasCaptions
                    ? 'cursor-not-allowed border-white/10 bg-white/5 text-white/40'
                    : captionsEnabled
                    ? 'border-primary-400 bg-primary-600/30 text-primary-200'
                    : 'border-white/15 bg-white/10 text-white hover:border-primary-400/60 hover:bg-white/20'
                }`}
              >
                <Captions className="h-3.5 w-3.5" aria-hidden="true" />
                <span>CC</span>
              </button>
              {!hasCaptions && (
                <span
                  role="tooltip"
                  className="pointer-events-none absolute bottom-full right-0 mb-2 whitespace-nowrap rounded-lg border border-white/15 bg-ink-900/95 px-2.5 py-1 text-[11px] font-medium text-ink-200 opacity-0 shadow-lg transition group-hover/cc:opacity-100"
                >
                  No captions available
                </span>
              )}
            </div>

            <div ref={speedMenuRef} className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowControls(true);
                  setSpeedOpen((open) => !open);
                }}
                aria-haspopup="menu"
                aria-expanded={speedOpen}
                aria-label={`Playback speed ${playbackRate}x`}
                className="inline-flex h-7 min-w-[44px] touch-manipulation items-center justify-center rounded-md border border-white/15 bg-white/10 px-2 text-xs font-semibold tabular-nums text-white transition hover:border-primary-400/60 hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400"
              >
                {playbackRate}x
              </button>

              {speedOpen && (
                <div
                  role="menu"
                  aria-label="Playback speed options"
                  onClick={(e) => e.stopPropagation()}
                  className="absolute bottom-full right-0 z-30 mb-2 w-36 overflow-hidden rounded-xl border border-white/15 bg-ink-900/95 p-1 shadow-xl backdrop-blur"
                >
                  <p className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-ink-400">
                    Playback speed
                  </p>
                  {PLAYBACK_SPEEDS.map((rate) => {
                    const selected = playbackRate === rate;
                    return (
                      <button
                        key={rate}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        onClick={() => selectPlaybackRate(rate)}
                        className={`flex w-full touch-manipulation items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                          selected
                            ? 'bg-primary-600/25 font-semibold text-primary-300'
                            : 'text-white/90 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        <span className="tabular-nums">
                          {rate}x{rate === 1 ? ' (Normal)' : ''}
                        </span>
                        {selected && <Check className="h-3.5 w-3.5 shrink-0 text-primary-400" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={toggleFullscreen}
              className="touch-manipulation rounded p-1 transition hover:text-primary-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400"
              aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            >
              {fullscreen ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
