"use client";

import { useParams, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { api, type Row } from "@/lib/api";
import { VideoInvite } from "@/components/video-invite";
import { VideoRoom, type JoinGrant, type MeetInfo } from "@/components/video-room";

/** Staff side of Darpann Meet: join an online meeting with the CRM session. */
export default function MeetPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const q = useQuery({
    queryKey: ["meet", id],
    queryFn: () => api.get<MeetInfo & Row>(`/api/meetings/${id}/video`),
    retry: false, staleTime: Infinity,
  });

  if (q.isLoading) return <Center><Loader2 className="h-6 w-6 animate-spin text-white" /></Center>;
  if (q.error || !q.data) return <Center><p className="text-slate-200">{(q.error as Error)?.message || "Meeting not found"}</p></Center>;

  const m = q.data;
  return (
    <VideoRoom meeting={m} defaultName={m.your_name} nameLocked
      getToken={() => api.post<JoinGrant>(`/api/meetings/${id}/video/join`)}
      toolbar={m.can_invite ? <VideoInvite meetingId={m.id} dark /> : null}
      onExit={() => router.push("/meetings")} />
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <div className="grid min-h-dvh place-items-center bg-[#0f1b3d] p-6 text-center">{children}</div>;
}
