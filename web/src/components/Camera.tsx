"use client";

import { useEffect, useRef, useState } from "react";

type TorchConstraints = MediaTrackConstraints & { advanced: Array<{ torch: boolean }> };

async function turnTorchOn(track: MediaStreamTrack) {
  try {
    await track.applyConstraints({ advanced: [{ torch: true }] } as TorchConstraints);
  } catch {}
}

export function Camera({
  onCapture,
  onClose,
}: {
  onCapture: (file: File) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const systemCameraRef = useRef<HTMLInputElement>(null);
  const shootingRef = useRef(false);
  const [unavailable, setUnavailable] = useState(false);
  const handlers = useRef({ onCapture, onClose });

  useEffect(() => {
    handlers.current = { onCapture, onClose };
  });

  useEffect(() => {
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setUnavailable(true);
        return;
      }
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } },
          audio: false,
        });
      } catch {
        if (!cancelled) setUnavailable(true);
        return;
      }
      if (cancelled) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        void video.play().catch(() => {});
      }
      const track = stream.getVideoTracks()[0];
      if (track) {
        await turnTorchOn(track);
        if (!cancelled) retry = setTimeout(() => void turnTorchOn(track), 300);
      }
    }

    void start();
    return () => {
      cancelled = true;
      clearTimeout(retry);
      stopStream();
    };
  }, []);

  function stopStream() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }

  function takeFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    stopStream();
    handlers.current.onCapture(file);
  }

  function shoot() {
    const video = videoRef.current;
    if (shootingRef.current || !video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) return;
    shootingRef.current = true;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          shootingRef.current = false;
          return;
        }
        stopStream();
        handlers.current.onCapture(new File([blob], "receipt.jpg", { type: "image/jpeg" }));
      },
      "image/jpeg",
      0.92,
    );
  }

  const corner = "absolute h-8 w-8 border-white/80";

  return (
    <div role="dialog" aria-modal="true" aria-label="Scan a receipt" className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      <video ref={videoRef} playsInline muted autoPlay className="absolute inset-0 h-full w-full object-cover" />

      {unavailable && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-8 text-center">
          <p className="text-lg font-medium">The camera didn’t start here.</p>
          <p className="text-sm text-white/70">Use the phone’s own camera instead. Turn its flash on for a clearer read.</p>
          <button
            type="button"
            onClick={() => systemCameraRef.current?.click()}
            className="h-12 rounded-xl bg-accent px-6 font-semibold text-white"
          >
            Use the phone’s camera
          </button>
        </div>
      )}

      <div className={`pointer-events-none absolute inset-x-8 top-24 bottom-44 mx-auto max-w-md ${unavailable ? "hidden" : ""}`}>
        <span className={`${corner} left-0 top-0 rounded-tl-lg border-l-2 border-t-2`} />
        <span className={`${corner} right-0 top-0 rounded-tr-lg border-r-2 border-t-2`} />
        <span className={`${corner} bottom-0 left-0 rounded-bl-lg border-b-2 border-l-2`} />
        <span className={`${corner} bottom-0 right-0 rounded-br-lg border-b-2 border-r-2`} />
        <p className="absolute inset-x-0 -top-8 text-center text-sm text-white/80">Fit the whole receipt in the frame</p>
      </div>

      <div className="relative flex px-4 pt-[max(1rem,env(safe-area-inset-top))]">
        <button
          type="button"
          onClick={() => {
            stopStream();
            handlers.current.onClose();
          }}
          className="h-11 min-w-11 rounded-full bg-black/50 px-4 text-sm font-medium"
        >
          Cancel
        </button>
      </div>

      <div className="relative mt-auto flex items-center justify-center px-4 pb-[max(2rem,env(safe-area-inset-bottom))]">
        <button
          type="button"
          aria-label="Take photo"
          onClick={shoot}
          disabled={unavailable}
          className="disabled:invisible grid h-[76px] w-[76px] place-items-center rounded-full border-4 border-white active:scale-95"
        >
          <span className="h-14 w-14 rounded-full bg-white" />
        </button>
        <button
          type="button"
          onClick={() => pickerRef.current?.click()}
          className="absolute right-4 bottom-[max(2.75rem,calc(env(safe-area-inset-bottom)+1.25rem))] h-11 rounded-full bg-black/50 px-4 text-sm font-medium"
        >
          Choose photo
        </button>
        <input
          ref={pickerRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={takeFile}
        />
        <input ref={systemCameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={takeFile} />
      </div>
    </div>
  );
}
