import React, { useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Linking } from 'react-native';
import { Video, ResizeMode } from 'expo-av';
import * as Clipboard from 'expo-clipboard';
import { Channel } from './iptvCore';

interface Props {
  channel: Channel | null;
  onNotify: (msg: string) => void;
  onPlaying: (url: string) => void;
}

export function LivePlayer({ channel, onNotify, onPlaying }: Props) {
  const reportedPlaying = useRef(false);
  const videoRef = useRef<Video>(null);
  const [hasError, setHasError] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);

  if (!channel) {
    return (
      <View style={styles.card}>
        <View style={styles.emptyStage}>
          <View style={styles.playBadge}>
            <Text style={styles.playIcon}>▶</Text>
          </View>
          <Text style={styles.emptyTitle}>Toque em um canal abaixo para assistir</Text>
          <Text style={styles.emptySub}>Baixe as fontes públicas ou teste os canais</Text>
        </View>
      </View>
    );
  }

  const copyLink = async () => {
    await Clipboard.setStringAsync(channel.url);
    onNotify('Link do stream copiado!');
  };

  const openExternal = async () => {
    try {
      await Linking.openURL(channel.url);
    } catch {
      onNotify('Não foi possível abrir o player externo.');
    }
  };

  const openFullscreen = async () => {
    try {
      await videoRef.current?.presentFullscreenPlayer();
    } catch {
      openExternal();
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.videoWrap}>
        {!hasError ? (
          <Video
            key={channel.url}
            ref={videoRef}
            source={{
              uri: channel.url,
              headers: channel.httpHeaders && Object.keys(channel.httpHeaders).length > 0
                ? channel.httpHeaders
                : undefined,
            }}
            style={styles.video}
            resizeMode={ResizeMode.CONTAIN}
            shouldPlay={isPlaying}
            useNativeControls
            onPlaybackStatusUpdate={(status) => {
              if (status.isLoaded && status.isPlaying && !reportedPlaying.current) {
                reportedPlaying.current = true;
                onPlaying(channel.url);
              }
            }}
            onError={() => setHasError(true)}
            onLoad={() => setHasError(false)}
          />
        ) : (
          <View style={styles.errorOverlay}>
            <Text style={styles.errorTitle}>Não foi possível reproduzir este stream</Text>
            <Text style={styles.errorSub} numberOfLines={1}>
              {channel.name}
            </Text>
            <TouchableOpacity style={styles.extBtn} onPress={openExternal}>
              <Text style={styles.extBtnText}>Abrir no VLC / Player Externo</Text>
            </TouchableOpacity>
          </View>
        )}

        <View style={styles.topBadges} pointerEvents="none">
          <View style={styles.liveBadge}>
            <View style={styles.liveDot} />
            <Text style={styles.liveText}>AO VIVO</Text>
          </View>
          {channel.group ? (
            <View style={styles.groupBadge}>
              <Text style={styles.groupText} numberOfLines={1}>
                {channel.group}
              </Text>
            </View>
          ) : null}
        </View>
      </View>

      <View style={styles.bottomBar}>
        <View style={styles.infoCol}>
          <Text style={styles.chName} numberOfLines={1}>
            {channel.name}
          </Text>
          <Text
            style={[
              styles.chPing,
              channel.status === 'online'
                ? { color: '#22C55E' }
                : channel.status === 'offline'
                ? { color: '#EF4444' }
                : { color: '#A3A3B5' },
            ]}
          >
            {channel.status === 'online' && channel.latencyMs
              ? `● Resposta HTTP: ${channel.latencyMs} ms`
              : `● ${channel.status}`}
          </Text>
        </View>

        <View style={styles.actionsRow}>
          <TouchableOpacity
            style={styles.smallBtn}
            onPress={() => {
              setHasError(false);
              setIsPlaying((p) => !p);
            }}
          >
            <Text style={styles.smallBtnTxt}>{isPlaying ? 'Pausar' : 'Tocar'}</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.smallBtn} onPress={copyLink}>
            <Text style={styles.smallBtnTxt}>Copiar URL</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.smallBtn} onPress={openFullscreen}>
            <Text style={styles.smallBtnTxt}>Tela cheia</Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#050507',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#2E2E3A',
    overflow: 'hidden',
    marginBottom: 10,
  },
  emptyStage: {
    height: 150,
    backgroundColor: '#150B0E',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  playBadge: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#E50914',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  playIcon: { color: '#FFF', fontSize: 18, fontWeight: '800', marginLeft: 2 },
  emptyTitle: { color: '#FFF', fontSize: 13.5, fontWeight: '700' },
  emptySub: { color: '#A3A3B5', fontSize: 11.5, marginTop: 3 },
  videoWrap: {
    height: 176,
    backgroundColor: '#09090D',
    position: 'relative',
    justifyContent: 'center',
  },
  video: { width: '100%', height: '100%' },
  errorOverlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    backgroundColor: '#160B0E',
  },
  errorTitle: { color: '#FFFFFF', fontSize: 13, fontWeight: '700', textAlign: 'center' },
  errorSub: { color: '#A3A3B5', fontSize: 11.5, marginTop: 3, marginBottom: 10 },
  extBtn: {
    backgroundColor: '#E50914',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  extBtnText: { color: '#FFF', fontSize: 12, fontWeight: '700' },
  topBadges: {
    position: 'absolute',
    top: 10,
    left: 10,
    flexDirection: 'row',
    gap: 6,
  },
  liveBadge: {
    backgroundColor: '#E50914',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#FFF' },
  liveText: { color: '#FFF', fontSize: 9.5, fontWeight: '800' },
  groupBadge: {
    backgroundColor: 'rgba(10,10,14,0.78)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 5,
    maxWidth: 160,
  },
  groupText: { color: '#E2E8F0', fontSize: 9.5, fontWeight: '600' },
  bottomBar: {
    backgroundColor: '#111116',
    paddingHorizontal: 12,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  infoCol: { flex: 1 },
  chName: { color: '#FFF', fontSize: 13, fontWeight: '700' },
  chPing: { fontSize: 11, fontWeight: '600', marginTop: 1 },
  actionsRow: { flexDirection: 'row', gap: 6 },
  smallBtn: {
    backgroundColor: '#272732',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 6,
  },
  smallBtnTxt: { color: '#FFF', fontSize: 10.5, fontWeight: '600' },
});
