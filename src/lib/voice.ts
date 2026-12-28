export type VoiceLang = 'en-IN' | 'hi-IN';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function speakText(text: string, lang: VoiceLang = 'en-IN'): void {
  if (!isSpeechSynthesisSupported() || !text.trim()) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang;
    utterance.rate = 1;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore synthesis failure on unsupported devices
  }
}

export function stopSpeaking(): void {
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore
  }
}

export interface VoiceSessionCallbacks {
  lang: VoiceLang;
  onTranscript: (transcript: string, isFinal: boolean) => void;
  onError: (code: 'unsupported' | 'denied' | 'error', message: string) => void;
  onEnd: () => void;
}

export interface VoiceSessionHandle {
  stop: () => void;
}

export function startVoiceRecognition(callbacks: VoiceSessionCallbacks): VoiceSessionHandle | null {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    callbacks.onError(
      'unsupported',
      'Voice recognition is not supported in this browser. Use the text box below instead.'
    );
    return null;
  }

  const recognition = new Ctor();
  recognition.lang = callbacks.lang;
  recognition.interimResults = true;
  recognition.continuous = true;
  recognition.maxAlternatives = 1;

  let finalTranscript = '';

  recognition.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      const text = res[0]?.transcript ?? '';
      if (res.isFinal) {
        finalTranscript = `${finalTranscript} ${text}`.trim();
      } else {
        interim = `${interim} ${text}`.trim();
      }
    }
    const combined = `${finalTranscript} ${interim}`.trim();
    callbacks.onTranscript(combined, interim.length === 0 && finalTranscript.length > 0);
  };

  recognition.onerror = (event) => {
    if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
      callbacks.onError(
        'denied',
        'Microphone access was denied. Click the lock/camera icon in your browser address bar to allow microphone access, or type below.'
      );
    } else if (event.error === 'no-speech') {
      callbacks.onError('error', 'No speech detected. Try speaking again or type below.');
    } else {
      callbacks.onError('error', `Voice input stopped (${event.error}). You can type instead.`);
    }
  };

  recognition.onend = () => {
    callbacks.onEnd();
  };

  try {
    recognition.start();
  } catch {
    callbacks.onError('error', 'Could not start microphone. Please type your request below.');
    return null;
  }

  return {
    stop: () => {
      try {
        recognition.stop();
      } catch {
        // Ignore
      }
    },
  };
}
