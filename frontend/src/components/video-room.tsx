"use client";

/** Darpann Meet – the in-browser video call used by staff (/meet/[id]) and guests (/join/[token]). */
import "@livekit/components-styles";

import Image from "next/image";
import { useEffect, useState, type ReactNode } from "react";
import { LiveKitRoom, PreJoin, VideoConference, type LocalUserChoices } from "@livekit/components-react";
import { CalendarClock, Loader2, PhoneOff, RotateCcw, ShieldCheck, User, Video } from "lucide-react";

export type MeetInfo = {
  id: number; title: string; scheduled_label?: string; duration_minutes?: number; status?: string;
  host_name?: string | null; company_name?: string; enabled?: boolean;
};
export type JoinGrant = { url: string; token: string };

type Stage = "lobby" | "connecting" | "call" | "left";

export function VideoRoom({ meeting, defaultName, nameLocked, getToken, toolbar, onExit }: {
  meeting: MeetInfo;
  defaultName?: string;
  /** staff join under their CRM name; guests type theirs */
  nameLocked?: boolean;
  getToken: (name: string) => Promise<JoinGrant>;
  /** extra buttons in the in-call header (e.g. Invite) */
  toolbar?: ReactNode;
  onExit?: () => void;
}) {
  const [stage, setStage] = useState<Stage>("lobby");
  const [choices, setChoices] = useState<LocalUserChoices | null>(null);
  const [grant, setGrant] = useState<JoinGrant | null>(null);
  const [error, setError] = useState("");

  useEffect(() => { document.title = `${meeting.title} · Darpann Meet`; }, [meeting.title]);

  const join = async (c: LocalUserChoices) => {
    const name = (nameLocked ? defaultName : c.username)?.trim() || "";
    if (name.length < 2) { setError("Please enter your name"); return; }
    setError(""); setChoices(c); setStage("connecting");
    try {
      setGrant(await getToken(name));
      setStage("call");
    } catch (e) {
      setError((e as Error).message || "Could not join the meeting");
      setStage("lobby");
    }
  };

  if (stage === "call" && grant && choices) {
    return (
      <div className="darpann-meet flex h-dvh flex-col bg-[#0b1430]" data-lk-theme="default">
        <CallHeader meeting={meeting}>{toolbar}</CallHeader>
        <LiveKitRoom className="min-h-0 flex-1" serverUrl={grant.url} token={grant.token} connect
          audio={choices.audioEnabled ? { deviceId: choices.audioDeviceId } : false}
          video={choices.videoEnabled ? { deviceId: choices.videoDeviceId } : false}
          options={{ adaptiveStream: true, dynacast: true }}
          onDisconnected={() => setStage("left")}
          onError={(e) => setError(e.message)}>
          <VideoConference />
        </LiveKitRoom>
      </div>
    );
  }

  if (stage === "left") {
    return (
      <Shell meeting={meeting}>
        <div className="text-center">
          <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-white/10"><PhoneOff className="h-6 w-6 text-white" /></div>
          <h2 className="mt-4 text-xl font-semibold text-white">You left the meeting</h2>
          {error ? <p className="mt-2 text-sm text-red-300">{error}</p> : <p className="mt-2 text-sm text-slate-300">Thanks for joining.</p>}
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button onClick={() => { setGrant(null); setStage("lobby"); }}
              className="inline-flex items-center gap-2 rounded-lg bg-[#c99a2e] px-5 py-2.5 text-sm font-semibold text-[#0f1b3d] hover:brightness-110">
              <RotateCcw className="h-4 w-4" />Rejoin
            </button>
            {onExit ? (
              <button onClick={onExit} className="rounded-lg border border-white/20 px-5 py-2.5 text-sm font-semibold text-white hover:bg-white/10">
                Back to CRM
              </button>
            ) : null}
          </div>
        </div>
      </Shell>
    );
  }

  return (
    <Shell meeting={meeting}>
      {meeting.enabled === false ? (
        <p className="rounded-lg bg-amber-500/15 p-4 text-center text-sm text-amber-200">
          Video calls are not set up yet. Please ask your administrator to add the LiveKit keys.
        </p>
      ) : meeting.status === "Cancelled" ? (
        <p className="rounded-lg bg-white/10 p-4 text-center text-sm text-slate-200">This meeting was cancelled.</p>
      ) : (
        <div data-lk-theme="default" className="darpann-meet">
          <PreJoin onSubmit={join} onError={(e) => setError(cameraHelp(e))} joinLabel={stage === "connecting" ? "Joining…" : "Join meeting"}
            userLabel="Your name" defaults={{ username: defaultName || "", videoEnabled: true, audioEnabled: true }}
            persistUserChoices={false} />
          {stage === "connecting" ? <p className="mt-3 flex items-center justify-center gap-2 text-sm text-slate-300"><Loader2 className="h-4 w-4 animate-spin" />Connecting…</p> : null}
          {error ? <p className="mt-3 text-center text-sm text-red-300">{error}</p> : null}
          <p className="mt-5 flex items-center justify-center gap-1.5 text-xs text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5" />Private, encrypted call. Only people with the meeting link can join.
          </p>
        </div>
      )}
    </Shell>
  );
}

function cameraHelp(e: Error): string {
  if (/permission|notallowed|denied/i.test(e.name + e.message)) {
    return "Camera or microphone access is blocked. Allow it in your browser's address bar, then try again.";
  }
  if (/notfound|device/i.test(e.name + e.message)) return "No camera or microphone was found. You can still join with them turned off.";
  return e.message;
}

function Shell({ meeting, children }: { meeting: MeetInfo; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-[#0f1b3d] text-white">
      <header className="flex items-center justify-between px-4 py-4 sm:px-8">
        <Image src="/logo.png" alt="Darpann Investments" width={180} height={52} className="h-9 w-auto sm:h-11" priority />
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3 py-1 text-xs font-semibold tracking-wide text-[#e3bf62]">
          <Video className="h-3.5 w-3.5" />DARPANN MEET
        </span>
      </header>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-4 pb-10 sm:px-6">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-bold sm:text-3xl">{meeting.title}</h1>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-sm text-slate-300">
            {meeting.scheduled_label ? <span className="inline-flex items-center gap-1.5"><CalendarClock className="h-4 w-4" />{meeting.scheduled_label}</span> : null}
            {meeting.host_name ? <span className="inline-flex items-center gap-1.5"><User className="h-4 w-4" />Host: {meeting.host_name}</span> : null}
          </div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 shadow-2xl sm:p-6">{children}</div>
      </main>
    </div>
  );
}

function CallHeader({ meeting, children }: { meeting: MeetInfo; children?: ReactNode }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => { const t = setInterval(() => setSecs((s) => s + 1), 1000); return () => clearInterval(t); }, []);
  const mm = String(Math.floor(secs / 60)).padStart(2, "0");
  const ss = String(secs % 60).padStart(2, "0");
  return (
    <div className="flex items-center gap-3 border-b border-white/10 px-3 py-2 text-white sm:px-5">
      <Image src="/logo-mark.png" alt="" width={32} height={32} className="h-8 w-8" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold">{meeting.title}</div>
        <div className="text-xs tabular-nums text-slate-400">{mm}:{ss}</div>
      </div>
      {children}
    </div>
  );
}
