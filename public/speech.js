// "Read this to me": speaks the screen with the phone's own voice, for anyone
// who finds reading hard or tiring. Uses the browser's built-in speech, so
// nothing is sent to a server. Prefers a Jamaican English voice where the
// phone has one, then other English voices.

const PREFERRED = ['en-JM', 'en-GB', 'en-US'];

export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

function pickVoice() {
  const voices = window.speechSynthesis.getVoices();
  for (const lang of PREFERRED) {
    const v = voices.find((x) => x.lang === lang) || voices.find((x) => x.lang?.replace('_', '-') === lang);
    if (v) return v;
  }
  return voices.find((x) => x.lang?.startsWith('en')) || null;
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
