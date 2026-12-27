// Title voice sting — created and played lazily on the first pointer/keyboard
// gesture while the title screen is visible. Browsers require a user gesture
// before audio can start, and creating the media element only at that moment
// avoids stalling page load in embedded/headless WebKit builds. The short clip
// may continue over the first moment of gameplay.
// No background music or other sound effects are played.

const TITLE_VOICE_ID = 'title-voice';
const TITLE_VOICE_SRC = 'audio/title-voice.mp3';

let audioEl = null;
let titleEl = null;
let started = false;
let pending = false;
let listenersAttached = false;

function setVoicing(on) {
  if (titleEl) titleEl.classList.toggle('is-voicing', Boolean(on));
}

function isTitleVisible() {
  return document.documentElement.dataset.screen === 'title';
}

function detachGestureListeners() {
  if (!listenersAttached) return;
  listenersAttached = false;
  window.removeEventListener('pointerdown', onGesture, true);
  window.removeEventListener('keydown', onGesture, true);
}

function onGesture() {
  if (!isTitleVisible()) return;
  tryPlay();
}

function createAudio() {
  if (audioEl) return audioEl;
  const audio = new Audio();
  audio.id = TITLE_VOICE_ID;
  audio.preload = 'none';
  audio.src = TITLE_VOICE_SRC;
  audio.addEventListener('playing', () => {
    setVoicing(true);
    window.dispatchEvent(new CustomEvent('teste:voiceplay'));
  });
  audio.addEventListener('pause', () => setVoicing(false));
  audio.addEventListener('ended', () => setVoicing(false));
  audio.addEventListener('error', () => {
    pending = false;
    setVoicing(false);
  });
  // Attached after the first gesture so the DOM stays free of media elements
  // during initial page load.
  if (titleEl) titleEl.appendChild(audio);
  audioEl = audio;
  return audio;
}

function tryPlay() {
  if (started || pending) return;
  const audio = createAudio();
  pending = true;
  let result;
  try {
    result = audio.play();
  } catch {
    pending = false;
    return;
  }
  if (result && typeof result.then === 'function') {
    result.then(
      () => {
        started = true;
        pending = false;
        setVoicing(true);
        detachGestureListeners();
      },
      () => {
        // User-activation refusal: keep listening for the next gesture.
        pending = false;
        setVoicing(false);
      },
    );
  } else {
    started = true;
    pending = false;
    setVoicing(true);
    detachGestureListeners();
  }
}

/** Wire gesture listeners for the title voice. Safe to call more than once. */
export function initTitleVoice() {
  if (typeof document === 'undefined') return;
  titleEl = document.getElementById('title-screen');
  if (listenersAttached) return;
  listenersAttached = true;
  window.addEventListener('pointerdown', onGesture, true);
  window.addEventListener('keydown', onGesture, true);
}

/** Snapshot for the debug/e2e hook. */
export function getTitleVoiceState() {
  return {
    started,
    pending,
    paused: audioEl ? audioEl.paused : true,
    ended: audioEl ? audioEl.ended : false,
    currentTime: audioEl ? Number(audioEl.currentTime.toFixed(3)) : 0,
    duration: audioEl && Number.isFinite(audioEl.duration) ? Number(audioEl.duration.toFixed(3)) : 0,
  };
}
