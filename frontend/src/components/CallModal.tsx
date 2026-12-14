import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ControlBar, LiveKitRoom, VideoConference } from '@livekit/components-react';
import { Phone, PhoneOff, Video, X } from 'lucide-react';
import { chatCallsAPI } from '../lib/api';

export type CallState = 'Ringing' | 'In Call' | 'Ended';

export interface CallModalProps {
  open?: boolean;
  roomName: string;
  participantName?: string;
  displayTitle?: string;
  token?: string | null;
  serverUrl?: string | null;
  callState?: CallState;
  isIncoming?: boolean;
  callerName?: string;
  errorMessage?: string | null;
  onAcceptIncoming?: () => void;
  onConnected?: () => void;
  onEndCall?: () => void;
  onClose: () => void;
}

/**
 * Generate a lightweight in-memory PCM WAV data URI for a soft dual-tone ringtone
 * so the <audio> element works reliably without external network dependencies.
 */
function buildRingtoneWavDataUri(): string {
  const sampleRate = 8000;
  const durationSec = 1.6;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    // Two short rings (0-0.45s and 0.6-1.05s), then silence
    const active = (t >= 0 && t < 0.45) || (t >= 0.6 && t < 1.05);
    const val = active
      ? 0.22 * (Math.sin(2 * Math.PI * 440 * t) + Math.sin(2 * Math.PI * 480 * t))
      : 0;
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, val)) * 32767, true);
  }

  let binary = '';
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

export default function CallModal({
  open = true,
  roomName,
  participantName,
  displayTitle,
  token: externalToken = null,
  serverUrl: externalServerUrl = null,
  callState: externalCallState,
  isIncoming = false,
  callerName,
  errorMessage: externalError = null,
  onAcceptIncoming,
  onConnected,
  onEndCall,
  onClose,
}: CallModalProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [fetchedToken, setFetchedToken] = useState<string | null>(null);
  const [fetchedUrl, setFetchedUrl] = useState<string | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [internalState, setInternalState] = useState<CallState>('Ringing');
  const ringtoneSrc = useMemo(() => buildRingtoneWavDataUri(), []);

  const token = externalToken ?? fetchedToken;
  const serverUrl = externalServerUrl ?? fetchedUrl;
  const callState: CallState = externalCallState ?? internalState;
  const errorMessage = externalError ?? fetchError;
  const resolvedTitle = displayTitle || roomName;

  // Standalone mode: if caller only passes { roomName, participantName, onClose }, fetch token on mount
  useEffect(() => {
    if (!open || isIncoming || externalToken || externalServerUrl || !roomName) return;
    let cancelled = false;
    setFetchError(null);
    setInternalState('Ringing');
    chatCallsAPI
      .getToken({ room_name: roomName, participant_name: participantName || 'Team Member' })
      .then((res) => {
        if (cancelled) return;
        setFetchedToken(res.token);
        setFetchedUrl(res.url);
      })
      .catch((err) => {
        if (cancelled) return;
        setFetchError(err instanceof Error ? err.message : 'Could not fetch LiveKit call token.');
        setInternalState('Ended');
      });
    return () => {
      cancelled = true;
    };
  }, [open, isIncoming, externalToken, externalServerUrl, roomName, participantName]);

  const handleConnected = () => {
    setInternalState('In Call');
    onConnected?.();
  };

  const handleEndCall = () => {
    setInternalState('Ended');
    if (onEndCall) {
      onEndCall();
    } else {
      onClose();
    }
  };

  // Play the <audio> ringtone while an incoming call is in the "Ringing" state
  useEffect(() => {
    const audioEl = audioRef.current;
    if (!audioEl) return;

    if (open && isIncoming && callState === 'Ringing') {
      audioEl.currentTime = 0;
      void audioEl.play().catch(() => {
        // Browser autoplay policy may block until user interaction
      });
    } else {
      audioEl.pause();
      audioEl.currentTime = 0;
    }

    return () => {
      audioEl.pause();
      audioEl.currentTime = 0;
    };
  }, [open, isIncoming, callState]);

  // Track active call duration once connected
  useEffect(() => {
    if (!open || callState !== 'In Call') {
      setElapsedSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, callState]);

  const formattedDuration = `${String(Math.floor(elapsedSeconds / 60)).padStart(2, '0')}:${String(
    elapsedSeconds % 60
  ).padStart(2, '0')}`;

  if (!open) {
    return (
      <audio ref={audioRef} src={ringtoneSrc} loop preload="auto" className="hidden" />
    );
  }

  const badgeTone =
    callState === 'In Call'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
      : callState === 'Ringing'
      ? 'bg-amber-500/15 text-amber-300 border-amber-500/40 animate-pulse'
      : 'bg-slate-500/15 text-slate-300 border-slate-500/40';

  const canMountRoom = Boolean(token && serverUrl) && callState !== 'Ended' && !(isIncoming && callState === 'Ringing');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <style>{`
        .lk-room-container {
          --lk-bg: #141520;
          --lk-bg2: #101116;
          --lk-bg3: #1b1d2c;
          --lk-control-bg: #25273a;
          --lk-control-hover-bg: #a98ae8;
          --lk-control-active-bg: #a98ae8;
          --lk-fg: #ffffff;
          --lk-fg2: #cbd5e1;
          --lk-border-color: #25273a;
          background-color: #141520 !important;
          color: #ffffff !important;
        }
        .lk-room-container .lk-video-conference,
        .lk-room-container .lk-video-conference-inner,
        .lk-room-container .lk-grid-layout-wrapper,
        .lk-room-container .lk-focus-layout-wrapper,
        .lk-room-container .lk-control-bar {
          background-color: #141520 !important;
          border-color: #25273a !important;
        }
      `}</style>

      {/* Hidden <audio> ringtone element for incoming calls */}
      <audio ref={audioRef} src={ringtoneSrc} loop preload="auto" className="hidden" />

      <div className="w-full max-w-5xl h-[82vh] min-h-[520px] flex flex-col rounded-2xl border border-[#25273a] bg-[#141520] shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-[#25273a] flex items-center justify-between gap-3 bg-[#101116]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-full bg-[#a98ae8]/20 border border-[#a98ae8]/40 flex items-center justify-center text-[#a98ae8] shrink-0">
              <Video className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-white truncate">{resolvedTitle}</h3>
                <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${badgeTone}`}>
                  {callState}
                  {callState === 'In Call' ? ` · ${formattedDuration}` : ''}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                Room: <span className="font-mono text-slate-300">{roomName}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {callState !== 'Ended' && (
              <button
                type="button"
                onClick={handleEndCall}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-colors"
              >
                <PhoneOff className="w-3.5 h-3.5" />
                <span>End Call</span>
              </button>
            )}
            <button
              type="button"
              onClick={callState === 'Ended' ? onClose : handleEndCall}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#25273a]"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Call Body */}
        <div className="flex-1 min-h-0 relative bg-[#141520] flex flex-col">
          {errorMessage && (
            <div className="mx-5 mt-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {errorMessage}
            </div>
          )}

          {isIncoming && callState === 'Ringing' ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-5">
              <div className="w-20 h-20 rounded-full bg-[#a98ae8]/20 border-2 border-[#a98ae8] flex items-center justify-center text-[#a98ae8] animate-pulse">
                <Phone className="w-9 h-9" />
              </div>
              <div>
                <p className="text-xs uppercase tracking-widest text-amber-300 font-semibold">Incoming Call</p>
                <h4 className="mt-1 text-xl font-bold text-white">{callerName || resolvedTitle}</h4>
                <p className="mt-1 text-xs text-slate-400">is inviting you to a LiveKit audio/video call</p>
              </div>
              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleEndCall}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
                >
                  <PhoneOff className="w-4 h-4" />
                  <span>Decline</span>
                </button>
                <button
                  type="button"
                  onClick={onAcceptIncoming}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                >
                  <Phone className="w-4 h-4" />
                  <span>Accept Call</span>
                </button>
              </div>
            </div>
          ) : callState === 'Ended' ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
              <div className="w-16 h-16 rounded-full bg-slate-800 border border-[#25273a] flex items-center justify-center text-slate-400">
                <PhoneOff className="w-7 h-7" />
              </div>
              <div>
                <h4 className="text-base font-semibold text-white">Call Ended</h4>
                <p className="mt-1 text-xs text-slate-400">
                  Your session in <span className="text-slate-200">{resolvedTitle}</span> has ended.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold"
              >
                Return to Chat
              </button>
            </div>
          ) : canMountRoom ? (
            <div className="lk-room-container bg-[#141520] text-white h-full w-full rounded-lg overflow-hidden flex flex-col">
              <LiveKitRoom
                video={true}
                audio={true}
                token={token!}
                serverUrl={serverUrl!}
                connect={true}
                data-lk-theme="default"
                onConnected={handleConnected}
                onDisconnected={handleEndCall}
                className="flex-1 min-h-0 flex flex-col bg-[#141520]"
              >
                <div className="flex-1 min-h-0 overflow-hidden bg-[#141520]">
                  <VideoConference />
                </div>
                <div className="border-t border-[#25273a] bg-[#141520] px-4 py-2 flex items-center justify-between gap-3">
                  <ControlBar variation="minimal" controls={{ leave: false }} />
                  <button
                    type="button"
                    onClick={handleEndCall}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold shrink-0"
                  >
                    <PhoneOff className="w-3.5 h-3.5" />
                    <span>End Call</span>
                  </button>
                </div>
              </LiveKitRoom>
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
              <div className="w-16 h-16 rounded-full bg-[#a98ae8]/15 border border-[#a98ae8]/50 flex items-center justify-center text-[#a98ae8] animate-pulse">
                <Phone className="w-7 h-7" />
              </div>
              <div>
                <h4 className="text-base font-semibold text-white">Ringing {resolvedTitle}...</h4>
                <p className="mt-1 text-xs text-slate-400">Connecting to LiveKit media server...</p>
              </div>
              <button
                type="button"
                onClick={handleEndCall}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
              >
                <PhoneOff className="w-3.5 h-3.5" />
                <span>End Call</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
