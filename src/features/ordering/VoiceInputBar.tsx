import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send, Square, Volume2, VolumeX } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  startVoiceRecognition,
  stopSpeaking,
  type VoiceLang,
  type VoiceSessionHandle,
} from '@/lib/voice';

interface VoiceInputBarProps {
  value: string;
  onChange: (val: string) => void;
  onSubmit: (text: string) => void;
  placeholder: string;
  submitLabel?: string;
  loading?: boolean;
  autoFocusVoice?: boolean;
  speechReplyText?: string | null;
}

export function VoiceInputBar({
  value,
  onChange,
  onSubmit,
  placeholder,
  submitLabel = 'Parse',
  loading = false,
  autoFocusVoice = false,
  speechReplyText = null,
}: VoiceInputBarProps) {
  const [lang, setLang] = useState<VoiceLang>('en-IN');
  const [listening, setListening] = useState(false);
  const [voiceMessage, setVoiceMessage] = useState<string | null>(null);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const sessionRef = useRef<VoiceSessionHandle | null>(null);
  const supported = isSpeechRecognitionSupported();
  const ttsSupported = isSpeechSynthesisSupported();

  useEffect(() => {
    return () => {
      sessionRef.current?.stop();
      stopSpeaking();
    };
  }, []);

  useEffect(() => {
    if (autoFocusVoice && supported && !listening) {
      setVoiceMessage('Tap "Speak" and say your items in English or Hindi.');
    }
  }, [autoFocusVoice, supported, listening]);

  useEffect(() => {
    if (!ttsEnabled || !speechReplyText || !ttsSupported) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(speechReplyText);
      u.lang = lang;
      window.speechSynthesis.speak(u);
    } catch {
      // Ignore synthesis errors
    }
  }, [ttsEnabled, speechReplyText, lang, ttsSupported]);

  function handleStartListening() {
    setVoiceMessage(null);
    if (!supported) {
      setVoiceMessage(
        'Voice input is not supported in this browser. Type your items in the box instead.'
      );
      return;
    }

    const handle = startVoiceRecognition({
      lang,
      onTranscript: (transcript) => {
        onChange(transcript);
      },
      onError: (_code, message) => {
        setVoiceMessage(message);
        setListening(false);
      },
      onEnd: () => {
        setListening(false);
      },
    });

    if (handle) {
      sessionRef.current = handle;
      setListening(true);
    }
  }

  function handleStopListening() {
    sessionRef.current?.stop();
    sessionRef.current = null;
    setListening(false);
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5" role="group" aria-label="Voice language">
          <span className="text-xs text-[#4F5C6A]">Language:</span>
          <button
            type="button"
            disabled={listening}
            onClick={() => setLang('en-IN')}
            className={`px-2.5 py-1 rounded-[6px] text-xs font-medium border cursor-pointer disabled:opacity-60 ${
              lang === 'en-IN'
                ? 'bg-[#FCE5DE] border-[#AD3B24] text-[#AD3B24]'
                : 'bg-white border-[#C9D2DC] text-[#4F5C6A]'
            }`}
          >
            English / Hinglish (en-IN)
          </button>
          <button
            type="button"
            disabled={listening}
            onClick={() => setLang('hi-IN')}
            className={`px-2.5 py-1 rounded-[6px] text-xs font-medium border cursor-pointer disabled:opacity-60 ${
              lang === 'hi-IN'
                ? 'bg-[#FCE5DE] border-[#AD3B24] text-[#AD3B24]'
                : 'bg-white border-[#C9D2DC] text-[#4F5C6A]'
            }`}
          >
            Hindi (hi-IN)
          </button>
        </div>

        {ttsSupported && (
          <button
            type="button"
            onClick={() => {
              if (ttsEnabled) stopSpeaking();
              setTtsEnabled((v) => !v);
            }}
            className="inline-flex items-center gap-1 text-xs text-[#4F5C6A] hover:text-[#252D38] cursor-pointer"
          >
            {ttsEnabled ? (
              <>
                <Volume2 className="w-3.5 h-3.5 text-[#AD3B24]" aria-hidden="true" />
                Voice readout on
              </>
            ) : (
              <>
                <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                Voice readout off
              </>
            )}
          </button>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <textarea
          rows={2}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="input-field flex-1 px-3 py-2 text-sm resize-none"
        />

        <div className="flex sm:flex-col gap-2 shrink-0">
          {listening ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={handleStopListening}
              className="flex-1 sm:flex-none"
            >
              <Square className="w-3.5 h-3.5" aria-hidden="true" />
              Stop
            </Button>
          ) : (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleStartListening}
              className="flex-1 sm:flex-none"
            >
              {supported ? (
                <Mic className="w-3.5 h-3.5 text-[#AD3B24]" aria-hidden="true" />
              ) : (
                <MicOff className="w-3.5 h-3.5 text-[#4F5C6A]" aria-hidden="true" />
              )}
              Speak
            </Button>
          )}

          <Button
            type="button"
            size="sm"
            loading={loading}
            disabled={!value.trim()}
            onClick={() => onSubmit(value.trim())}
            className="flex-1 sm:flex-none"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            {submitLabel}
          </Button>
        </div>
      </div>

      {listening && (
        <div className="flex items-center gap-2 rounded-[8px] bg-[#FCE5DE] border border-[#F4C4B6] px-3 py-1.5 text-xs font-medium text-[#AD3B24]">
          <span className="w-2 h-2 rounded-full bg-[#AD3B24]" />
          Listening ({lang})... Live transcript appears above. Click Stop when done.
        </div>
      )}

      {!supported && !voiceMessage && (
        <p className="text-xs text-[#4F5C6A]">
          Browser voice recognition is unavailable here — type your list above and click {submitLabel}.
        </p>
      )}

      {voiceMessage && (
        <div className="rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
          {voiceMessage}
        </div>
      )}
    </div>
  );
}
