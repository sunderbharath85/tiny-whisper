import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, type AppStatus } from "./api";
import { moodOf, type Mood } from "./lib/catalog";

const LABEL: Record<AppStatus["state"], string> = {
  idle: "Tiny Whisper",
  listening: "Listening",
  speaking: "Hearing you",
  transcribing: "Writing",
  recording_session: "Recording",
  transcribing_session: "Transcribing",
  error: "Error",
};

/// Bar heights (0–1) and speed per mood.
const BARS: Record<Mood, { h: number[]; speed: number; color: string }> = {
  idle: { h: [0.2, 0.3, 0.2, 0.3, 0.2], speed: 0, color: "rgba(255,255,255,.45)" },
  listening: { h: [0.3, 0.5, 0.35, 0.5, 0.3], speed: 1.6, color: "var(--ember)" },
  speaking: { h: [0.7, 1, 0.8, 1, 0.65], speed: 0.6, color: "var(--ember)" },
  thinking: { h: [0.35, 0.35, 0.35, 0.35, 0.35], speed: 1, color: "#9cc7ff" },
  recording: { h: [0.6, 0.9, 0.7, 0.9, 0.6], speed: 0.9, color: "var(--ember)" },
  error: { h: [0.25, 0.25, 0.25, 0.25, 0.25], speed: 0, color: "var(--danger)" },
};

/// How long an error stays on the island even if other statuses arrive (K6).
const ERROR_HOLD_MS = 5000;

/// The window (tauri.conf.json, 400×112) is bigger than the island so the
/// island can grow; the rest is transparent and lets clicks through.
const MAX_W = 384;
const PAD_X = 14;
const PAD_Y = 9;
/// A spring with a little overshoot, so size changes feel like the iPhone's
/// Dynamic Island rather than a linear slide.
const SPRING = "cubic-bezier(.3,1.35,.5,1)";

export default function Indicator() {
  const [latest, setLatest] = useState<AppStatus>({ state: "idle" });
  const [heldError, setHeldError] = useState<string | null>(null);
  const holdTimer = useRef<number | null>(null);

  useEffect(() => {
    document.body.style.background = "transparent";
    const off = api.onStatus((s) => {
      setLatest(s);
      if (s.state === "error") {
        setHeldError(s.message ?? "");
        if (holdTimer.current != null) window.clearTimeout(holdTimer.current);
        holdTimer.current = window.setTimeout(() => {
          holdTimer.current = null;
          setHeldError(null);
        }, ERROR_HOLD_MS);
      }
    });
    return () => {
      off.then((f) => f());
      if (holdTimer.current != null) window.clearTimeout(holdTimer.current);
    };
  }, []);

  // The island is sized from its content, measured here, so width and height
  // can be animated (CSS can't transition to `auto`).
  const content = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = content.current!;
    const measure = () => setSize({ w: el.offsetWidth, h: el.offsetHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const status: AppStatus = heldError != null ? { state: "error", message: heldError } : latest;
  const mood = moodOf(status);
  const bars = BARS[mood];
  const label =
    status.state === "error" && status.message
      ? status.message
      : status.state === "transcribing_session"
      ? `Transcribing ${status.percent.toFixed(0)}%`
      : LABEL[status.state];
  // Errors wrap onto more lines instead of being cut off: the window can't
  // be hovered for a tooltip, since it lets clicks through.
  const wraps = status.state === "error" && !!status.message;
  // The window is hidden while idle; collapsing here makes the island grow
  // into place when it is next shown.
  const open = status.state !== "idle";

  const width = Math.min(size.w + PAD_X * 2, MAX_W);
  const height = size.h + PAD_Y * 2;

  return (
    <div className="flex h-screen w-screen justify-center pt-1">
      <div
        id="island"
        role="status"
        aria-label={label}
        className="relative overflow-hidden bg-black text-white shadow-[0_10px_28px_-8px_rgba(0,0,0,.6)] ring-1 ring-white/[0.08]"
        style={{
          width,
          height,
          borderRadius: Math.min(height / 2, 22),
          opacity: open ? 1 : 0,
          transform: open ? "scale(1)" : "scale(.5)",
          transformOrigin: "top center",
          transition: `width .55s ${SPRING}, height .55s ${SPRING}, border-radius .55s ${SPRING}, transform .5s ${SPRING}, opacity .2s ease`,
        }}
      >
        <div
          ref={content}
          className="absolute flex w-max items-center gap-3"
          style={{ left: "50%", top: PAD_Y, transform: "translateX(-50%)", maxWidth: MAX_W - PAD_X * 2 }}
        >
          <span className="flex h-4 shrink-0 items-center gap-[2.5px]" aria-hidden="true">
            {bars.h.map((h, i) => (
              <span
                key={i}
                className="w-[2.5px] rounded-full transition-all duration-500"
                style={{
                  height: `${h * 100}%`,
                  background: bars.color,
                  animation:
                    mood === "thinking"
                      ? `pulse-op 1s ease-in-out ${i * 0.12}s infinite`
                      : bars.speed
                      ? `bar ${bars.speed + i * 0.11}s ease-in-out ${i * 0.07}s infinite`
                      : undefined,
                }}
              />
            ))}
          </span>
          <span
            key={label}
            className={`text-[12.5px] font-medium tracking-tight [animation:island-text_.35s_ease] ${
              wraps ? "line-clamp-3 leading-snug text-white/90" : "truncate"
            }`}
          >
            {label}
          </span>
        </div>
      </div>
      <style>{`
        @keyframes pulse-op { 0%,100% { opacity:.25 } 50% { opacity:1 } }
        @keyframes island-text { from { opacity:0; filter:blur(3px) } to { opacity:1; filter:none } }
      `}</style>
    </div>
  );
}
