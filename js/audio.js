// Audio playback. Live mode: play short-lived presigned S3 URLs returned by the adapter
// (or embedded in cards). Demo mode: browser speech synthesis as a local stand-in — no
// upstream audio exists for synthetic cards.

import { getSettings } from './store.js';

let currentAudio = null;

export function stopAudio() {
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.removeAttribute('src');
      currentAudio.load();
    } catch { /* ignore */ }
    currentAudio = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
  }
}

function speak(text) {
  return new Promise((resolve, reject) => {
    if (!text) { reject(new Error('No text to pronounce.')); return; }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      reject(new Error('Speech synthesis is not available on this device. Demo audio needs it.'));
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(String(text));
      utter.lang = 'zh-CN';
      utter.rate = 0.85;
      utter.onerror = (e) => {
        if (e.error === 'canceled' || e.error === 'interrupted') resolve();
        else reject(new Error('Speech synthesis failed.'));
      };
      window.speechSynthesis.speak(utter);
      resolve();
    } catch {
      reject(new Error('Speech synthesis failed.'));
    }
  });
}

function playUrl(url) {
  return new Promise((resolve, reject) => {
    if (!url) { reject(new Error('No audio URL available.')); return; }
    try {
      stopAudio();
      const audio = new Audio();
      audio.preload = 'auto';
      audio.src = url;
      currentAudio = audio;
      const cleanup = () => { audio.onplaying = null; audio.onerror = null; };
      audio.onplaying = () => { cleanup(); resolve(); };
      audio.onerror = () => { cleanup(); if (currentAudio === audio) currentAudio = null; reject(new Error('Audio could not be played.')); };
      const p = audio.play();
      if (p && typeof p.then === 'function') {
        p.catch((err) => {
          cleanup();
          reject(err);
        });
      }
    } catch (err) {
      reject(err);
    }
  });
}

async function playLive(url, fetchFresh) {
  if (url) {
    try {
      await playUrl(url);
      return;
    } catch {
      /* embedded URL may have expired (3600 s) — request a fresh one once */
    }
  }
  const fresh = await fetchFresh();
  if (!fresh) throw new Error('The adapter did not return an audio URL.');
  await playUrl(fresh);
}

/**
 * Play word audio.
 * @param {object} api façade client
 * @param {{wordId:number, text:string, url?:string|null}} opts
 */
export async function playWord(api, { wordId, text, url = null }) {
  if (getSettings().mode !== 'live') {
    return speak(text);
  }
  return playLive(url, async () => {
    const res = await api.getWordAudio(wordId);
    return res?.url || null;
  });
}

export async function playSentence(api, { sentenceId, text, url = null }) {
  if (getSettings().mode !== 'live') {
    return speak(text);
  }
  return playLive(url, async () => {
    if (sentenceId == null) throw new Error('This sentence has no audio id.');
    const res = await api.getSentenceAudio(sentenceId);
    return res?.url || null;
  });
}
