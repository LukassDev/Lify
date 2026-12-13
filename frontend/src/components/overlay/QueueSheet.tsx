import { Fragment, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent, type LayoutRectangle, type ViewStyle } from 'react-native';
import * as Haptics from 'expo-haptics';
import type { Track } from '@/types';
import { isMissingArtist } from '@/utils/artist';
import { removeFromQueue, reorderQueue, skipTo } from '@/services/audio/controller';
import { usePlayerStore } from '@/services/audio/store';
import { t } from '@/i18n';
import { colors, font, radius, spacing } from '@/theme/tokens';
import { Cover } from '../Cover';
import { Icon } from '../Icon';
import { IconButton } from '../IconButton';
import { PlayingWaves } from '../PlayingWaves';
import { BottomSheet } from '../Overlays';
import { SheetDivider } from './SheetDivider';
import { SheetHeader } from './SheetHeader';
import { showToast } from './ToastHost';
import { queueAutoScrollSpeed, queueDragCenter, queueDropIndex } from './queueDrag';

type QueueDrag = {
  items: Track[];
  recStart: number | undefined;
  centers: number[];
  from: number;
  to: number;
  touchOffset: number;
  startY: number;
  scrollTarget: number;
  dy: number;
  hasMoved: boolean;
  frame: number;
};

function dragFeedback() {
  if (Platform.OS === 'android' || Platform.OS === 'ios') {
    void Haptics.selectionAsync().catch(() => {});
  }
}

export function QueueSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const queue = usePlayerStore((state) => state.queue);
  const currentTrack = queue.items[queue.index] ?? null;
  const [preview, setPreview] = useState<{ from: number; dropLineY: number | null } | null>(null);
  const [dragOffset] = useState(() => new Animated.Value(0));
  const scroll = useRef<ScrollView>(null);
  const scrollY = useRef(0);
  const viewportHeight = useRef(0);
  const contentHeight = useRef(0);
  const rowLayouts = useRef<LayoutRectangle[]>([]);
  const activeDrag = useRef<QueueDrag | null>(null);

  const finishDrag = useCallback((releaseDy?: number) => {
    const drag = activeDrag.current;
    if (!drag) return;
    activeDrag.current = null;
    cancelAnimationFrame(drag.frame);
    setPreview(null);
    if (Platform.OS !== 'web') scroll.current?.setNativeProps({ scrollEnabled: true });

    const liveQueue = usePlayerStore.getState().queue;
    if (releaseDy === undefined || !drag.hasMoved
      || liveQueue.items !== drag.items || liveQueue.recStart !== drag.recStart) return;
    const center = queueDragCenter(drag.startY, releaseDy, scrollY.current, viewportHeight.current);
    const to = queueDropIndex(drag.centers, drag.from, center);
    if (to === drag.from) return;
    void reorderQueue(drag.from, to).then(dragFeedback).catch((error: unknown) => {
      showToast(error instanceof Error ? error.message : t('common.error'), { icon: 'warning-outline' });
    });
  }, []);

  const startDrag = useCallback((from: number, track: Track, touchOffset: number) => {
    const liveQueue = usePlayerStore.getState().queue;
    if (activeDrag.current || liveQueue.items[from] !== track || liveQueue.items.length < 2) return;
    const rows = liveQueue.items.map((_, index) => rowLayouts.current[index]);
    if (viewportHeight.current <= 0 || !rows.every(Boolean)) return;
    const centers = rows.map(({ y, height }) => y + height / 2);

    const drag: QueueDrag = {
      items: liveQueue.items,
      recStart: liveQueue.recStart,
      centers,
      from,
      to: from,
      touchOffset,
      startY: centers[from] - scrollY.current,
      scrollTarget: scrollY.current,
      dy: 0,
      hasMoved: false,
      frame: 0,
    };
    activeDrag.current = drag;
    if (Platform.OS !== 'web') scroll.current?.setNativeProps({ scrollEnabled: false });
    dragOffset.setValue(0);
    setPreview({ from, dropLineY: null });

    let lastFrame: number | undefined;
    const tick = (time: number) => {
      const elapsed = lastFrame === undefined ? 0 : Math.min(time - lastFrame, 32);
      lastFrame = time;
      const height = viewportHeight.current;
      const touchY = drag.startY + drag.dy + drag.touchOffset;
      const speed = drag.hasMoved ? queueAutoScrollSpeed(touchY, height) : 0;
      if (speed === 0) {
        drag.scrollTarget = scrollY.current;
      } else {
        const maxScroll = Math.max(0, contentHeight.current - height);
        const nextY = Math.max(0, Math.min(maxScroll, drag.scrollTarget + speed * elapsed / 1000));
        if (nextY !== drag.scrollTarget) {
          drag.scrollTarget = nextY;
          scroll.current?.scrollTo({ y: nextY, animated: false });
        }
      }

      const center = queueDragCenter(drag.startY, drag.dy, scrollY.current, height);
      dragOffset.setValue(center - centers[from]);
      const to = queueDropIndex(centers, from, center);
      if (to !== drag.to) {
        drag.to = to;
        const row = rows[to];
        const dropLineY = to === from ? null : row.y + (to > from ? row.height : 0);
        setPreview({ from, dropLineY });
      }
      drag.frame = requestAnimationFrame(tick);
    };
    drag.frame = requestAnimationFrame(tick);
  }, [dragOffset]);

  const updateDrag = useCallback((dy: number) => {
    const drag = activeDrag.current;
    if (!drag) return;
    drag.dy = dy;
    if (!drag.hasMoved && Math.abs(dy) >= 6) {
      drag.hasMoved = true;
      dragFeedback();
    }
  }, []);

  useLayoutEffect(() => {
    const drag = activeDrag.current;
    if (drag && (!visible || drag.items !== queue.items || drag.recStart !== queue.recStart)) {
      finishDrag();
    }
    if (!visible) {
      rowLayouts.current = [];
      scrollY.current = 0;
      viewportHeight.current = 0;
      contentHeight.current = 0;
    }
  }, [visible, queue.items, queue.recStart, finishDrag]);

  useLayoutEffect(() => () => {
    const drag = activeDrag.current;
    if (drag) cancelAnimationFrame(drag.frame);
    activeDrag.current = null;
  }, []);

  return (
    <>
      <BottomSheet visible={visible} onClose={onClose} contentStyle={s.sheet}>
        <View style={s.content}>
          <SheetHeader title={currentTrack?.title ?? t('player.nextUp')} subtitle={currentTrack?.artist} artworkUrl={currentTrack?.artworkUrl} />
          <ScrollView
            ref={scroll}
            style={s.list}
            contentContainerStyle={s.listContent}
            contentInsetAdjustmentBehavior="never"
            scrollEnabled={!preview}
            scrollEventThrottle={16}
            removeClippedSubviews={false}
            bounces={!preview}
            onLayout={({ nativeEvent }) => { viewportHeight.current = nativeEvent.layout.height; }}
            onContentSizeChange={(_width, height) => { contentHeight.current = height; }}
            onScroll={({ nativeEvent }) => { scrollY.current = nativeEvent.contentOffset.y; }}
            showsVerticalScrollIndicator
          >
            {queue.items.length === 0 ? (
              <Text style={s.empty}>{t('player.queueEmpty')}</Text>
            ) : queue.items.map((track, index) => (
              <Fragment key={`${track.id}-${index}`}>
                {index === queue.recStart ? (
                  <View style={s.suggestionsHeader}>
                    <SheetDivider style={s.suggestionLine} />
                    <Text style={s.suggestionsTitle}>{t('player.recommended')}</Text>
                    <SheetDivider style={s.suggestionLine} />
                  </View>
                ) : null}
                <QueueItem
                  track={track}
                  index={index}
                  count={queue.items.length}
                  current={index === queue.index}
                  dragOffset={preview?.from === index ? dragOffset : null}
                  onLayout={({ nativeEvent }) => { rowLayouts.current[index] = nativeEvent.layout; }}
                  onDragStart={startDrag}
                  onDragMove={updateDrag}
                  onDragEnd={finishDrag}
                  onSelect={() => void skipTo(index)}
                  onRemove={() => void removeFromQueue(index).catch((error: unknown) => {
                    showToast(error instanceof Error ? error.message : t('common.error'), { icon: 'warning-outline' });
                  })}
                />
              </Fragment>
            ))}
            {preview?.dropLineY != null ? (
              <View pointerEvents="none" style={[s.dropLine, { top: preview.dropLineY - 1 }]} />
            ) : null}
          </ScrollView>
        </View>
      </BottomSheet>
    </>
  );
}

function QueueItem({
  track, index, count, current, dragOffset,
  onLayout, onDragStart, onDragMove, onDragEnd, onSelect, onRemove,
}: {
  track: Track;
  index: number;
  count: number;
  current: boolean;
  dragOffset: Animated.Value | null;
  onLayout: (event: LayoutChangeEvent) => void;
  onDragStart: (index: number, track: Track, touchOffset: number) => void;
  onDragMove: (dy: number) => void;
  onDragEnd: (releaseDy?: number) => void;
  onSelect: () => void;
  onRemove: () => void;
}) {
  const playing = usePlayerStore((state) => state.status === 'playing');
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => count > 1,
    onPanResponderGrant: (event) => onDragStart(index, track, event.nativeEvent.locationY - dragHandleSize / 2),
    onPanResponderMove: (_event, gesture) => onDragMove(gesture.dy),
    onPanResponderRelease: (_event, gesture) => onDragEnd(gesture.dy),
    onPanResponderTerminationRequest: () => false,
    onPanResponderTerminate: () => onDragEnd(),
  }), [count, index, track, onDragStart, onDragMove, onDragEnd]);

  return (
    <Animated.View
      onLayout={onLayout}
      style={[s.row, current && s.current, dragOffset && [s.dragging, { transform: [{ translateY: dragOffset }] }]]}
    >
      <Pressable accessibilityRole="button" accessibilityLabel={track.title} onPress={onSelect} style={s.main}>
        <View style={s.coverWrap}>
          <Cover uri={track.artworkUrl} size={48} radius={8} />
          {current ? <View style={s.coverOverlay}>{playing ? <PlayingWaves /> : <Icon name="stats-chart" size={18} color={colors.accent} />}</View> : null}
        </View>
        <View style={s.trackCopy}>
          <Text numberOfLines={1} style={[s.trackTitle, current && s.currentText]}>{track.title}</Text>
          <Text numberOfLines={1} style={s.artist}>{isMissingArtist(track.artist) ? t('artist.unknown') : track.artist}</Text>
        </View>
      </Pressable>
      <IconButton icon="close" label={t('player.remove')} onPress={onRemove} size={20} color={colors.textMuted} />
      <View accessibilityRole="button" accessibilityLabel={t('player.reorderTrack')} style={[s.dragHandle, dragHandleTouchStyle]} {...pan.panHandlers}>
        <View pointerEvents="none">
          <Icon name="reorder-two-outline" size={22} color={colors.textMuted} />
        </View>
      </View>
    </Animated.View>
  );
}

const dragHandleSize = 44;
const dragHandleTouchStyle = Platform.OS === 'web' ? { touchAction: 'none' } as ViewStyle : undefined;

const s = StyleSheet.create({
  sheet: { gap: 0, minHeight: 0 },
  content: { gap: spacing.sm, flexShrink: 1, minHeight: 0 },
  list: { maxHeight: 520, flexShrink: 1, minHeight: 0 },
  listContent: { paddingBottom: spacing.lg },
  empty: { padding: spacing.md, color: colors.textMuted, fontSize: font.md },
  suggestionsHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  suggestionLine: { flex: 1 },
  suggestionsTitle: { color: colors.textMuted, fontSize: font.sm, fontWeight: '600' },
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.sm, borderRadius: radius.md },
  main: { flex: 1, minWidth: 0, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  coverWrap: { position: 'relative' },
  coverOverlay: { ...StyleSheet.absoluteFill, borderRadius: 8, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' },
  current: { backgroundColor: 'rgba(143,190,232,0.12)' },
  dragging: { backgroundColor: colors.surface, zIndex: 2, elevation: 4, opacity: 0.94 },
  dropLine: { position: 'absolute', left: spacing.sm, right: spacing.sm, height: 2, backgroundColor: colors.accent, zIndex: 3, elevation: 5 },
  trackCopy: { flex: 1, minWidth: 0, gap: 2 },
  trackTitle: { color: colors.text, fontSize: font.md },
  currentText: { color: colors.accent, fontWeight: '600' },
  artist: { color: '#A8A8A8', fontSize: 13 },
  dragHandle: { width: dragHandleSize, height: dragHandleSize, alignItems: 'center', justifyContent: 'center' },
});
