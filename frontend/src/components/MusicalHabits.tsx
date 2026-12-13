import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { type ListeningStats } from '@/features/stats/stats';
import { activityBuckets, dateKey, habitMetrics, localDate, shiftDay, shiftMonth, type ActivityScale, type loadHabitHistory } from '@/features/stats/habits';
import { t, useTranslation } from '@/i18n';
import { colors } from '@/theme/tokens';
import { Icon, type IconName } from './Icon';
import { IconButton } from './IconButton';
import { durationLabel } from './ListeningNumber';

const habitAccent = '#a8c9a0';
const activityColors = ['#30342f', '#3c5040', '#58745a', '#779c74', '#a8c9a0'];
const clock = (hour: number) => String(hour % 24).padStart(2, '0') + ':00';

function CardTitle({ icon, title }: { icon: IconName; title: string }) {
  return <View style={s.inline}><Icon name={icon} color={habitAccent} size={19} /><Text accessibilityRole="header" style={s.heading}>{title}</Text></View>;
}

type Bar = { label: string; seconds: number; outside?: boolean };
function Bars({ values, selected, onSelect }: { values: Bar[]; selected: number; onSelect: (i: number) => void }) {
  const max = Math.max(1, ...values.map(value => value.seconds));
  return <View style={s.plot}>{values.map((bar, i) => <Pressable key={i} style={s.column} accessibilityRole="button"
    accessibilityState={{selected: i === selected}} accessibilityLabel={bar.label + ', ' + (bar.outside ? t('stats.outside') : durationLabel(bar.seconds))}
    onPress={() => onSelect(i)}>
    <View style={{ width: '82%', maxWidth: 42, borderRadius: 4, height: bar.seconds ? Math.max(5, 76 * bar.seconds / max) : 2,
      backgroundColor: i === selected ? habitAccent : bar.seconds ? activityColors[2] : activityColors[0], opacity: bar.outside ? .45 : 1 }} />
  </Pressable>)}</View>;
}

type Props = { stats: ListeningStats; range: { start: number; end: number }; history: Awaited<ReturnType<typeof loadHabitHistory>> };
export function MusicalHabits({ stats, history, range }: Props) {
  const language = useTranslation();
  const locale = language === 'pt' ? 'pt-PT' : 'en-GB';
  const date = (d: Date, options: Intl.DateTimeFormatOptions) => d.toLocaleDateString(locale, options);
  const short = (d: Date) => date(d, { day: 'numeric', month: 'short' });
  const full = (d: Date) => date(d, { day: 'numeric', month: 'long', year: 'numeric' });
  const end = localDate(dateKey(new Date((range.start > Date.now() ? range.end - 1 : Math.min(range.end - 1, Date.now())))));
  const start = localDate(dateKey(new Date(Math.max(range.start, history.first ?? end.getTime()))));
  const daily = useMemo(() => new Map(stats.days.map(day => [day.date, day.seconds])), [stats.days]);
  const metrics = habitMetrics(stats, start, end);
  const hours = Array.from({length: 24}, (_, h) => ({ label: clock(h) + ' – ' + clock(h + 1), seconds: stats.hours.find(row => row.hour === h)?.seconds ?? 0 }));
  const peak = hours.reduce((best, item, i) => item.seconds > hours[best].seconds ? i : best, 0);
  const record = stats.days.reduce<ListeningStats['days'][number] | undefined>((best, day) => day.seconds > (best?.seconds ?? 0) ? day : best, undefined);
  const [hour, setHour] = useState<number | null>(null);
  const [scale, setScale] = useState<ActivityScale>('daily');
  const [bucket, setBucket] = useState<number | null>(null);
  const [monthOffset, setMonthOffset] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const month = shiftMonth(end, monthOffset);
  const monthLabel = date(month, { month: 'long', year: 'numeric' });
  const firstSlot = (month.getDay() + 6) % 7;
  const monthDays = shiftDay(shiftMonth(month, 1), -1).getDate();
  const calendarMax = stats.days.reduce((max, day) => Math.max(max, day.seconds), 1);
  const buckets = activityBuckets(daily, end, scale);
  const rangeLabel = (a: Date, b: Date) => dateKey(a) === dateKey(b) ? short(a) : short(a) + ' – ' + short(b);
  const activity = buckets.map(item => ({ label: rangeLabel(item.start, item.end), seconds: item.seconds, outside: item.end < start }));
  const selected = bucket === null ? null : activity[bucket];
  const genreTotal = metrics.genres.reduce((sum, item) => sum + item.seconds, 0);
  const changeMonth = (delta: number) => { setMonthOffset(monthOffset + delta); setPicked(null); };
  return <View style={s.stack}>
    <Text accessibilityRole="header" style={s.title}>{t('stats.habits')}</Text>
    <View style={s.pair}>
      <View style={[s.card, s.paired]}><CardTitle icon="time-outline" title={t('stats.when')} />
        <Text style={s.value}>{hours[peak].seconds || hour !== null ? hours[hour ?? peak].label : '—'}</Text>
        <Text style={s.muted}>{hour !== null ? durationLabel(hours[hour].seconds) : t(hours[peak].seconds ? 'stats.peakHint' : 'stats.noTime')}</Text>
        <Bars values={hours} selected={hour ?? (hours[peak].seconds ? peak : -1)} onSelect={i => setHour(i === hour ? null : i)} />
        <View style={s.between}>{['00h', '06h', '12h', '18h', '23h'].map(label => <Text key={label} style={s.axis}>{label}</Text>)}</View>
      </View>
      <View style={[s.card, s.paired, s.record]}><CardTitle icon="trophy-outline" title={t('stats.recordTitle')} />
        <Text style={s.recordNumber}>{record ? durationLabel(record.seconds) : '—'}</Text>
        {record && <Text style={s.heading}>{full(localDate(record.date))}</Text>}
        <Text style={s.muted}>{t(record ? 'stats.recordHint' : 'stats.noTime')}</Text>
      </View>
    </View>
    <View style={s.metrics}>{([
      ['flame-outline', 'stats.streak', metrics.streak], ['calendar-outline', 'stats.active', metrics.active],
      ['headset-outline', 'stats.average', durationLabel(metrics.average)],
    ] as const).map(([icon, key, value]) => <View key={key} style={s.metric}><Icon name={icon} size={17} color={habitAccent} />
      <Text style={s.metricValue}>{value}</Text><Text style={s.muted}>{t(key)}</Text></View>)}</View>
    <View style={s.card}><CardTitle icon="stats-chart-outline" title={t('stats.activity')} />
      <View style={s.tabs}>{(['daily','weekly','monthly'] as const).map(item => <Pressable key={item} accessibilityRole="button"
        accessibilityState={{ selected: item === scale }} style={[s.tab, item === scale && s.chosen]}
        onPress={() => { setScale(item); setBucket(null); }}><Text style={[s.axis, item === scale && s.highlight]}>{t(`stats.${item}`)}</Text></Pressable>)}</View>
      <Text style={s.value}>{selected?.outside ? '—' : durationLabel(selected?.seconds ?? activity.reduce((sum, item) => sum + item.seconds, 0))}</Text>
      <Text style={s.muted}>{selected ? selected.label + (selected.outside ? ' · ' + t('stats.outside') : '') : t('stats.periodTotal') + ' · ' + rangeLabel(buckets[0].start, end)}</Text>
      <Bars values={activity} selected={bucket ?? -1} onSelect={i => setBucket(i === bucket ? null : i)} />
      <View style={s.between}><Text style={s.axis}>{short(buckets[0].start)}</Text><Text style={s.axis}>{short(end)}</Text></View>
    </View>
    <View style={s.card}><CardTitle icon="calendar-outline" title={t('stats.calendar')} />
      <View style={s.between}><Text style={s.month}>{monthLabel.charAt(0).toLocaleUpperCase(locale) + monthLabel.slice(1)}</Text><View style={s.inline}>
        <IconButton icon="chevron-back" disabled={month <= shiftMonth(start, 0)} onPress={() => changeMonth(-1)} label={t('stats.previousMonth')} />
        <IconButton icon="chevron-forward" disabled={monthOffset >= 0} onPress={() => changeMonth(1)} label={t('stats.nextMonth')} /></View></View>
      <View style={s.week}>{Array.from({length:7}, (_, i) => <Text key={i} style={s.weekday}>{date(new Date(2024,0,1+i), {weekday:'short'}).slice(0, 3)}</Text>)}</View>
      {Array.from({length:Math.ceil((firstSlot + monthDays)/7)}, (_, week) => <View key={week} style={s.week}>{Array.from({length:7}, (_, col) => {
        const n = week * 7 + col - firstSlot + 1;
        if (n < 1 || n > monthDays) return <View key={col} style={s.cell} />;
        const d = shiftDay(month, n - 1), key = dateKey(d), seconds = daily.get(key) ?? 0;
        const outside = d < start || d > end;
        const level = Math.ceil(4 * seconds / calendarMax);
        return <Pressable key={col} accessibilityRole="button" disabled={outside} accessibilityState={{ disabled: outside, selected: key === picked }}
          accessibilityLabel={full(d) + ', ' + (outside ? t('stats.outside') : durationLabel(seconds))} onPress={() => setPicked(key)}
          style={[s.cell, {backgroundColor: outside ? 'transparent' : activityColors[level], borderColor: key === picked ? 'white' : '#30382f'}]}>
          <Text style={{color: outside ? '#777e74' : level > 2 ? '#182118' : '#e6ebe3', fontSize:12}}>{n}</Text></Pressable>;
      })}</View>)}
      <View style={s.legend}><Text style={s.axis}>{t('stats.low')}</Text>{activityColors.map(color => <View key={color} style={[s.swatch,{backgroundColor:color}]} />)}<Text style={s.axis}>{t('stats.high')}</Text></View>
      {picked && <Text style={s.muted}>{full(localDate(picked))} · {durationLabel(daily.get(picked) ?? 0)}</Text>}
    </View>
    <View style={s.card}><CardTitle icon="musical-notes-outline" title={t('stats.favouriteGenres')} /><Text style={s.muted}>{t(genreTotal ? 'stats.genreBasis' : 'stats.unknownGenres')}</Text>
      {metrics.genres.slice(0,5).map(genre => { const pct = genre.seconds / genreTotal * 100;
        return <View key={genre.name} style={s.genre}><View style={s.between}><Text style={s.heading}>{genre.name}</Text><Text style={s.axis}>{Math.round(pct)}%</Text></View>
          <View style={s.track}><View style={[s.fill, {width:`${pct}%`}]} /></View></View>; })}
    </View>
    <View style={s.inline}><Icon name="information-circle-outline" color={colors.textMuted} size={17} /><Text style={[s.muted,{flex:1}]}>{history.first === null ? t('stats.noHistory') : t('stats.since',{date:full(new Date(history.first))})}</Text></View>
  </View>;
}

const s = StyleSheet.create({
  stack:{gap:14}, title:{color:colors.text,fontSize:32,fontWeight:'900',letterSpacing:-1.3, marginTop:14},
  pair:{flexDirection:'row',flexWrap:'wrap',gap:12}, paired:{flexBasis:270,flexGrow:1},
  card:{padding:18,gap:12,borderRadius:18,backgroundColor:'#1c1e1b',borderColor:'#333831',borderWidth:1},
  record:{backgroundColor:'#222b21'}, recordNumber:{fontSize:48,fontWeight:'900',letterSpacing:-2,color:habitAccent},
  inline:{flexDirection:'row',gap:8,alignItems:'center'}, heading:{fontSize:16,fontWeight:'700',color:colors.text,flexShrink:1},
  value:{color:colors.text,fontSize:29,fontWeight:'800',letterSpacing:-1}, muted:{color:'#b8bdb5',fontSize:13,lineHeight:19},
  axis:{color:'#b8bdb5',fontSize:12}, between:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8},
  plot:{height:80,flexDirection:'row',alignItems:'flex-end',borderBottomWidth:1,borderColor:'#3b4339'}, column:{flex:1,height:'100%',justifyContent:'flex-end',alignItems:'center'},
  metrics:{flexDirection:'row',flexWrap:'wrap',gap:8}, metric:{backgroundColor:'#20231f',borderRadius:13,flexBasis:105,flexGrow:1,padding:12,gap:5},
  metricValue:{fontSize:23,fontWeight:'800',color:colors.text}, tabs:{alignSelf:'flex-start',flexDirection:'row',gap:4,flexWrap:'wrap'},
  tab:{paddingHorizontal:12,paddingVertical:8,borderRadius:16,backgroundColor:'#2a2e28'}, chosen:{backgroundColor:'#465d43'},highlight:{color:'#e4f2df'},
  month:{fontSize:19,fontWeight:'700',color:colors.text},week:{flexDirection:'row',gap:5},
  weekday:{flex:1,textAlign:'center',color:colors.textMuted,fontSize:12},cell:{flex:1,height:32,borderRadius:5,borderWidth:1,borderColor:'transparent',alignItems:'center',justifyContent:'center'},
  legend:{flexDirection:'row',gap:5,alignItems:'center',justifyContent:'flex-end'},swatch:{width:12,height:12,borderRadius:3},
  genre:{gap:7}, track:{height:5,borderRadius:3,backgroundColor:'#30342f',overflow:'hidden'},fill:{height:5,backgroundColor:habitAccent,borderRadius:3},
});
