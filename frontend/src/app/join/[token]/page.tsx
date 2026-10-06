"use client";

import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Loader2, VideoOff } from "lucide-react";
import { api, type Row } from "@/lib/api";
import { VideoRoom, type JoinGrant, type MeetInfo } from "@/components/video-room";

/** Guest side of Darpann Meet: leads/clients join from the invite link, no account needed. */
export default function JoinPage() {
  const { token } = useParams<{ token: string }>();
  const q = useQuery({
    queryKey: ["guest-meet", token],
    queryFn: () => api.get<MeetInfo & Row>(`/api/public/meet/${encodeURIComponent(token)}`),
    retry: false, staleTime: Infinity,
  });

  if (q.isLoading) {
    return <div className="grid min-h-dvh place-items-center bg-[#0f1b3d]"><Loader2 className="h-6 w-6 animate-spin text-white" /></div>;
  }
  if (q.error || !q.data) {
    return (
      <div className="grid min-h-dvh place-items-center bg-[#0f1b3d] p-6 text-center text-white">
        <div>
          <VideoOff className="mx-auto h-10 w-10 text-slate-400" />
          <p className="mt-4 text-lg font-semibold">{(q.error as Error)?.message || "This meeting link is not valid."}</p>
          <p className="mt-1 text-sm text-slate-400">Please contact Darpann Investments for a new link.</p>
        </div>
      </div>
    );
  }
  return (
    <VideoRoom meeting={q.data} defaultName={q.data.guest_name || ""}
      getToken={(name) => api.post<JoinGrant>(`/api/public/meet/${encodeURIComponent(token)}/join`, { name })} />
  );
}
