// Display settings for one kitchen screen, saved in that browser.
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';

const defaults = {
  columns: 'auto', visibleLines: '5', sort: 'oldest', readyLast: false, textSize: 'normal',
  timer: 'seconds', warnMinutes: 10, lateMinutes: 15,
  counters: true, allDay: false, sound: false,
};
export type KdsSettings = typeof defaults;

const KEY = 'bell-kds';
export function useKdsSettings() {
  const [settings, setSettings] = useState<KdsSettings>(() => {
    try { return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return defaults; }
  });
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(settings)); }, [settings]);
  return [settings, (change: Partial<KdsSettings>) => setSettings((current) => ({ ...current, ...change })), () => setSettings(defaults)] as const;
}

// One shared audio context: browsers only let it start after a tap or key press.
let audio: AudioContext | undefined;
export function chime() {
  audio ??= new AudioContext();
  void audio.resume();
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.frequency.value = 880;
  volume.gain.setValueAtTime(0.2, audio.currentTime);
  volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.6);
  tone.connect(volume).connect(audio.destination);
  tone.start();
  tone.stop(audio.currentTime + 0.6);
}

export function KdsSettingsDialog({ settings, set, reset, onClose }: {
  settings: KdsSettings; set: (change: Partial<KdsSettings>) => void; reset: () => void; onClose: () => void;
}) {
  const select = (label: string, key: 'columns' | 'visibleLines' | 'sort' | 'textSize' | 'timer', options: [string, string][]) => <label className="field-label">{label}
    <select className="field-select" data-testid={`kds-${key}`} value={settings[key]} onChange={(event) => set({ [key]: event.target.value })}>{options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select>
  </label>;
  const minutes = (label: string, key: 'warnMinutes' | 'lateMinutes') => <label className="field-label">{label}
    <input className="field-input" type="number" min={0} max={240} data-testid={`kds-${key}`} value={settings[key]} onChange={(event) => set({ [key]: Math.min(240, Math.max(0, Math.floor(Number(event.target.value)))) })} />
  </label>;
  const toggle = (label: string, key: 'readyLast' | 'counters' | 'allDay' | 'sound') => <label className="manager-check">
    <input type="checkbox" data-testid={`kds-${key}`} checked={settings[key]} onChange={(event) => { set({ [key]: event.target.checked }); if (key === 'sound' && event.target.checked) chime(); }} /> {label}
  </label>;
  return <div className="shade" role="presentation">
    <section className="dialog kds-dialog" role="dialog" aria-modal="true" aria-labelledby="kds-title">
      <div className="dialog-head">
        <div><h2 id="kds-title">Display settings</h2><div className="dialog-copy">Saved on this screen only.</div></div>
        <button className="close-button" aria-label="Close" data-testid="button-close-kds-settings" onClick={onClose}><X size={15} /></button>
      </div>
      <h3>Layout</h3>
      <div className="kds-fields">
        {select('Columns', 'columns', [['auto', 'Automatic'], ...['1', '2', '3', '4', '5', '6'].map((n): [string, string] => [n, n])])}
        {select('Visible item rows', 'visibleLines', ['3', '4', '5', '6', '8', '10'].map((n): [string, string] => [n, `${n} rows`]))}
        {select('Sort tickets', 'sort', [['oldest', 'Oldest first'], ['newest', 'Newest first'], ['name', 'By table or order name']])}
        {select('Text size', 'textSize', [['normal', 'Normal'], ['large', 'Large']])}
      </div>
      {toggle('Move ready tickets to the end', 'readyLast')}
      <h3>Timer</h3>
      <div className="kds-fields">
        {select('Ticket timer', 'timer', [['seconds', 'Minutes and seconds'], ['minutes', 'Minutes only'], ['off', 'Hidden']])}
        {minutes('Amber after (min, 0 = off)', 'warnMinutes')}
        {minutes('Red after (min, 0 = off)', 'lateMinutes')}
      </div>
      <h3>Counters and alerts</h3>
      {toggle('Show ticket, item and late counts', 'counters')}
      {toggle('Show totals of each item still to make', 'allDay')}
      {toggle('Play a sound for a new ticket', 'sound')}
      <div className="dialog-actions"><button type="button" className="button" onClick={reset}>Restore defaults</button><button type="button" className="button primary" onClick={onClose}>Done</button></div>
    </section>
  </div>;
}
