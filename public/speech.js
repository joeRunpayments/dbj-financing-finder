// "Read this to me": speaks the screen with the phone's own voice, for anyone
// who finds reading hard or tiring. Uses the browser's built-in speech and
// prefers voices that run on the phone itself, Jamaican English first.

const PREFERRED = ['en-JM', 'en-GB', 'en-US'];

export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

// Voices built into the phone come first: an online voice (Chrome's Google
// voices, for one) sends the words it reads to that service.
function pickVoice() {
  const all = window.speechSynthesis.getVoices();
  for (const pool of [all.filter((v) => v.localService), all]) {
    for (const lang of PREFERRED) {
      const v = pool.find((x) => x.lang?.replace('_', '-') === lang);
      if (v) return v;
    }
    const en = pool.find((x) => x.lang?.startsWith('en'));
    if (en) return en;
  }
  return null;
}

// Turns "J$500,000" into words a voice reads well, and drops symbols it would spell out.
export function speakable(text) {
  return text
    .replace(/J\$/g, ' Jamaican dollars ')
    .replace(/US\$/g, ' US dollars ')
    .replace(/(\d)M\b/g, '$1 million')
    .replace(/[✓○?]\s/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

let speaking = false;
export const isSpeaking = () => speaking;

export function stop() {
  if (!canSpeak()) return;
  window.speechSynthesis.cancel();
  speaking = false;
}

// Reads the parts in order; onEnd runs when it finishes or is stopped.
export function speak(parts, onEnd = () => {}) {
  if (!canSpeak()) return;
  stop();
  const voice = pickVoice();
  const chunks = parts.map(speakable).filter(Boolean);
  if (!chunks.length) return;
  speaking = true;
  chunks.forEach((text, i) => {
    const u = new SpeechSynthesisUtterance(text);
    if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = 'en-JM';
    u.rate = 0.95;
    if (i === chunks.length - 1) {
      u.onend = () => { speaking = false; onEnd(); };
      u.onerror = () => { speaking = false; onEnd(); };
    }
    window.speechSynthesis.speak(u);
  });
}
