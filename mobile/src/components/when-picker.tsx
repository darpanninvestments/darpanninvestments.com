import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Platform, ScrollView, Text, View } from 'react-native';

import { C } from '@/constants/theme';
import { inHours, tomorrowAt, when } from '@/lib/format';

import { Chip } from './ui';

const PRESETS: [string, () => Date][] = [
  ['In 1 hour', () => inHours(1)],
  ['This evening', () => { const d = new Date(); d.setHours(18, 0, 0, 0); return d.getTime() > Date.now() ? d : inHours(2); }],
  ['Tomorrow 10 AM', () => tomorrowAt(10)],
  ['In 3 days', () => { const d = tomorrowAt(10); d.setDate(d.getDate() + 2); return d; }],
  ['Next week', () => { const d = tomorrowAt(10); d.setDate(d.getDate() + 6); return d; }],
];

/** Quick presets + a native date/time picker. */
export function WhenPicker({ value, onChange }: { value: Date | null; onChange: (d: Date) => void }) {
  const [custom, setCustom] = useState(false);
  const openAndroid = () => {
    const base = value || tomorrowAt(10);
    DateTimePickerAndroid.open({
      value: base, mode: 'date', minimumDate: new Date(),
      onChange: (e, date) => {
        if (e.type !== 'set' || !date) return;
        DateTimePickerAndroid.open({
          value: date, mode: 'time',
          onChange: (e2, t) => { if (e2.type === 'set' && t) { const d = new Date(date); d.setHours(t.getHours(), t.getMinutes(), 0, 0); onChange(d); } },
        });
      },
    });
  };
  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
        {PRESETS.map(([label, fn]) => <Chip key={label} label={label} onPress={() => { setCustom(false); onChange(fn()); }} />)}
        <Chip label="Pick date & time" active={custom} onPress={() => (Platform.OS === 'android' ? openAndroid() : setCustom(!custom))} />
      </ScrollView>
      {custom && Platform.OS === 'ios' ? (
        <DateTimePicker value={value || tomorrowAt(10)} mode="datetime" display="inline" minimumDate={new Date()}
          onChange={(_, d) => d && onChange(d)} accentColor={C.primary} />
      ) : null}
      <Text style={{ fontSize: 15, fontWeight: '700', color: value ? C.text : C.faint }}>{value ? when(value.toISOString()) : 'Choose when'}</Text>
    </View>
  );
}
