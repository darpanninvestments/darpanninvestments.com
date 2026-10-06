import {
  AudioSession, isTrackReference, LiveKitRoom, useLocalParticipant, useRoomContext, useTracks, VideoTrack,
  type TrackReferenceOrPlaceholder,
} from '@livekit/react-native';
import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { Track, type LocalVideoTrack } from 'livekit-client';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Share, StyleSheet, Switch, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Avatar, Button, Icon, type IconName } from '@/components/ui';
import { C } from '@/constants/theme';
import { api, type Row } from '@/lib/api';

const BG = '#0B1430';
type Grant = { url: string; token: string };

/** Darpann Meet – WebRTC video call for an online meeting (same room as the web CRM and guest link). */
export default function MeetScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const info = useQuery({ queryKey: ['meet', id], queryFn: () => api.get<Row>(`/api/meetings/${id}/video`), staleTime: 60_000 });
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  const [grant, setGrant] = useState<Grant | null>(null);
  const [joining, setJoining] = useState(false);
  const [left, setLeft] = useState(false);

  // the audio session routes call audio to the speaker / headset; keep it for the screen's lifetime
  useEffect(() => {
    AudioSession.startAudioSession().catch(() => null);
    return () => { AudioSession.stopAudioSession().catch(() => null); };
  }, []);

  const join = async () => {
    setJoining(true);
    try {
      setGrant(await api.post<Grant>(`/api/meetings/${id}/video/join`));
      setLeft(false);
    } catch (e) { Alert.alert('Could not join', (e as Error).message); } finally { setJoining(false); }
  };

  const m = info.data;
  if (grant && !left) {
    return (
      <LiveKitRoom serverUrl={grant.url} token={grant.token} connect audio={mic} video={cam}
        options={{ adaptiveStream: { pixelDensity: 'screen' }, dynacast: true }}
        onDisconnected={() => setLeft(true)}
        onError={(e) => Alert.alert('Call problem', e.message)}>
        <CallView title={m?.title || 'Video meeting'} meetingId={Number(id)} canInvite={!!m?.can_invite} />
      </LiveKitRoom>
    );
  }

  return (
    <SafeAreaView style={styles.lobby}>
      <View style={styles.topBar}>
        <Pressable onPress={() => router.back()} hitSlop={12} accessibilityLabel="Close"><Icon name="close" size={22} color="#fff" /></Pressable>
        <View style={styles.pill}><Icon name="video" size={13} color="#E3BF62" /><Text style={styles.pillText}>DARPANN MEET</Text></View>
        <View style={{ width: 22 }} />
      </View>
      <View style={styles.lobbyBody}>
        <Image source={require('@/assets/images/logo-full.png')} style={{ width: 220, height: 64 }} contentFit="contain" />
        {info.isLoading ? <ActivityIndicator color="#fff" style={{ marginTop: 40 }} /> : info.error ? (
          <Text style={styles.err}>{(info.error as Error).message}</Text>
        ) : m ? (
          <>
            <Text style={styles.title}>{left ? 'You left the meeting' : m.title}</Text>
            <Text style={styles.sub}>{m.scheduled_label}{m.host_name ? ` · Host: ${m.host_name}` : ''}</Text>
            {m.enabled === false ? (
              <Text style={styles.err}>Video calls are not set up yet. Please ask your administrator to add the LiveKit keys.</Text>
            ) : (
              <View style={styles.card}>
                <Toggle icon={mic ? 'mic' : 'micOff'} label="Microphone" value={mic} onChange={setMic} />
                <Toggle icon={cam ? 'video' : 'videoOff'} label="Camera" value={cam} onChange={setCam} />
                <Text style={styles.as}>Joining as <Text style={{ fontWeight: '700', color: '#fff' }}>{m.your_name}</Text></Text>
                <Button title={left ? 'Rejoin meeting' : 'Join meeting'} icon="video" loading={joining} onPress={join}
                  style={{ backgroundColor: C.gold, marginTop: 16 }} />
                {m.can_invite ? <Button title="Invite lead" icon="share" variant="outline" onPress={() => invite(Number(id))}
                  style={{ marginTop: 10 }} /> : null}
              </View>
            )}
          </>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

async function invite(meetingId: number) {
  try {
    const r = await api.post<Row>(`/api/meetings/${meetingId}/video/invite`, { channel: 'link' });
    await Share.share({ message: r.message });
  } catch (e) { Alert.alert('Could not create invite', (e as Error).message); }
}

function Toggle({ icon, label, value, onChange }: { icon: IconName; label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.toggle}>
      <Icon name={icon} size={20} color={value ? '#fff' : '#94A3B8'} />
      <Text style={styles.toggleText}>{label}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: C.gold, false: '#334155' }} />
    </View>
  );
}

function CallView({ title, meetingId, canInvite }: { title: string; meetingId: number; canInvite: boolean }) {
  const room = useRoomContext();
  const { width, height } = useWindowDimensions();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const tracks = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }, { source: Track.Source.ScreenShare, withPlaceholder: false }]);
  const [front, setFront] = useState(true);
  const [secs, setSecs] = useState(0);
  useEffect(() => { const t = setInterval(() => setSecs((s) => s + 1), 1000); return () => clearInterval(t); }, []);

  // grid: 1 → full screen, 2 → stacked (portrait) / side by side (landscape), 3+ → two columns
  const n = Math.max(tracks.length, 1);
  const cols = n === 1 ? 1 : n === 2 ? (width > height ? 2 : 1) : 2;
  const rows = Math.ceil(n / cols);

  const flip = async () => {
    const track = localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack as LocalVideoTrack | undefined;
    if (!track) return;
    await track.restartTrack({ facingMode: front ? 'environment' : 'user' });
    setFront((f) => !f);
  };
  const leave = () => { room.disconnect(); };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: BG }}>
      <View style={styles.callHeader}>
        <View style={{ flex: 1 }}>
          <Text style={styles.callTitle} numberOfLines={1}>{title}</Text>
          <Text style={styles.callTime}>{String(Math.floor(secs / 60)).padStart(2, '0')}:{String(secs % 60).padStart(2, '0')} · {n} in call</Text>
        </View>
        {canInvite ? (
          <Pressable onPress={() => invite(meetingId)} style={styles.headerBtn} accessibilityLabel="Invite">
            <Icon name="share" size={16} color="#fff" /><Text style={styles.headerBtnText}>Invite</Text>
          </Pressable>
        ) : null}
      </View>
      <View style={styles.grid}>
        {tracks.map((t) => (
          <View key={`${t.participant.identity}-${t.source}`} style={[styles.tile, { width: `${100 / cols}%`, height: `${100 / rows}%` }]}>
            <Tile trackRef={t} mirror={t.participant.isLocal && front} />
          </View>
        ))}
      </View>
      <View style={styles.controls}>
        <Ctrl icon={isMicrophoneEnabled ? 'mic' : 'micOff'} off={!isMicrophoneEnabled} label={isMicrophoneEnabled ? 'Mute' : 'Unmute'}
          onPress={() => localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)} />
        <Ctrl icon={isCameraEnabled ? 'video' : 'videoOff'} off={!isCameraEnabled} label={isCameraEnabled ? 'Stop video' : 'Start video'}
          onPress={() => localParticipant.setCameraEnabled(!isCameraEnabled)} />
        <Ctrl icon="flip" label="Flip" onPress={flip} disabled={!isCameraEnabled} />
        <Ctrl icon="hangup" label="Leave" danger onPress={leave} />
      </View>
    </SafeAreaView>
  );
}

function Tile({ trackRef, mirror }: { trackRef: TrackReferenceOrPlaceholder; mirror: boolean }) {
  const name = trackRef.participant.name || trackRef.participant.identity;
  const showVideo = isTrackReference(trackRef) && !trackRef.publication.isMuted;
  return (
    <View style={styles.tileInner}>
      {showVideo ? (
        <VideoTrack trackRef={trackRef} style={StyleSheet.absoluteFill} objectFit={trackRef.source === Track.Source.ScreenShare ? 'contain' : 'cover'}
          mirror={mirror} />
      ) : (
        <View style={styles.noVideo}><Avatar name={name} size={64} /></View>
      )}
      <View style={styles.nameTag}>
        {trackRef.participant.isMicrophoneEnabled ? null : <Icon name="micOff" size={11} color="#FCA5A5" />}
        <Text style={styles.nameText} numberOfLines={1}>{trackRef.participant.isLocal ? `${name} (you)` : name}</Text>
      </View>
    </View>
  );
}

function Ctrl({ icon, label, onPress, off, danger, disabled }: {
  icon: IconName; label: string; onPress: () => void; off?: boolean; danger?: boolean; disabled?: boolean;
}) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityLabel={label} style={{ alignItems: 'center', opacity: disabled ? 0.4 : 1 }}>
      <View style={[styles.ctrl, off && { backgroundColor: '#fff' }, danger && { backgroundColor: C.danger }]}>
        <Icon name={icon} size={22} color={off ? BG : '#fff'} />
      </View>
      <Text style={styles.ctrlText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  lobby: { flex: 1, backgroundColor: C.navy },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 10 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 },
  pillText: { color: '#E3BF62', fontSize: 12, fontWeight: '700', letterSpacing: 1 },
  lobbyBody: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, paddingBottom: 40 },
  title: { color: '#fff', fontSize: 24, fontWeight: '800', textAlign: 'center', marginTop: 28 },
  sub: { color: '#CBD5E1', fontSize: 14, textAlign: 'center', marginTop: 6 },
  err: { color: '#FCD34D', fontSize: 15, textAlign: 'center', marginTop: 28, lineHeight: 22 },
  card: { width: '100%', maxWidth: 440, marginTop: 28, padding: 20, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  toggleText: { flex: 1, color: '#fff', fontSize: 16, fontWeight: '600' },
  as: { color: '#94A3B8', fontSize: 14, marginTop: 10 },
  callHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, gap: 12 },
  callTitle: { color: '#fff', fontSize: 16, fontWeight: '700' },
  callTime: { color: '#94A3B8', fontSize: 12, marginTop: 2, fontVariant: ['tabular-nums'] },
  headerBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7 },
  headerBtnText: { color: '#fff', fontWeight: '600', fontSize: 13 },
  grid: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 4 },
  tile: { padding: 4 },
  tileInner: { flex: 1, borderRadius: 16, overflow: 'hidden', backgroundColor: '#131F45' },
  noVideo: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  nameTag: { position: 'absolute', left: 8, bottom: 8, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, maxWidth: '85%' },
  nameText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  controls: { flexDirection: 'row', justifyContent: 'space-evenly', paddingTop: 14, paddingBottom: 8 },
  ctrl: { width: 58, height: 58, borderRadius: 29, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  ctrlText: { color: '#CBD5E1', fontSize: 12, marginTop: 6 },
});
