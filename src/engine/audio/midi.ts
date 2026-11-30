export interface MidiNote {
  note: number;
  start: number;
  duration: number;
  velocity: number;
}

export interface MidiData {
  notes: MidiNote[];
  duration: number;
  ppq: number;
}

/** Minimal Standard MIDI File parser (format 0/1, note on/off, tempo). */
export function parseMidi(bytes: Uint8Array): MidiData {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 14 || String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'MThd') {
    throw new Error('Not a MIDI file');
  }
  const tracks = view.getUint16(10);
  const division = view.getUint16(12);
  const ppq = division & 0x8000 ? 480 : division || 480;
  const notes: MidiNote[] = [];
  let tempo = 500000; // microseconds per quarter
  let offset = 14;
  let maxTick = 0;

  for (let t = 0; t < tracks && offset + 8 <= bytes.length; t++) {
    if (String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]) !== 'MTrk') break;
    const length = view.getUint32(offset + 4);
    const end = offset + 8 + length;
    let cursor = offset + 8;
    let tick = 0;
    const active = new Map<number, { tick: number; velocity: number }>();
    while (cursor < end) {
      let delta = 0;
      let byte = 0;
      do {
        byte = bytes[cursor++];
        delta = (delta << 7) | (byte & 0x7f);
      } while (byte & 0x80);
      tick += delta;
      const status = bytes[cursor];
      if (status === 0xff) {
        cursor++;
        const type = bytes[cursor++];
        let len = 0;
        do {
          byte = bytes[cursor++];
          len = (len << 7) | (byte & 0x7f);
        } while (byte & 0x80);
        if (type === 0x51 && len === 3) {
          tempo = (bytes[cursor] << 16) | (bytes[cursor + 1] << 8) | bytes[cursor + 2];
        }
        cursor += len;
        continue;
      }
      if (status & 0x80) cursor++;
      const command = status & 0xf0;
      const note = bytes[cursor++];
      const velocity = bytes[cursor++];
      if (command === 0x90 && velocity > 0) {
        active.set(note, { tick, velocity });
      } else if (command === 0x80 || (command === 0x90 && velocity === 0)) {
        const started = active.get(note);
        if (started) {
          const secondsPerTick = tempo / 1_000_000 / ppq;
          notes.push({
            note,
            start: started.tick * secondsPerTick,
            duration: Math.max(0.01, (tick - started.tick) * secondsPerTick),
            velocity: started.velocity / 127,
          });
          active.delete(note);
        }
      }
      maxTick = Math.max(maxTick, tick);
    }
    offset = end;
  }
  const secondsPerTick = tempo / 1_000_000 / ppq;
  return { notes, duration: maxTick * secondsPerTick, ppq };
}

/** Schedule MIDI notes on a synth (or drum) voice. */
export function scheduleMidi(
  ctx: BaseAudioContext,
  notes: MidiNote[],
  destination: AudioNode,
  when = 0,
  instrument: 'synth' | 'drums' = 'synth',
): AudioScheduledSourceNode[] {
  const sources: AudioScheduledSourceNode[] = [];
  for (const note of notes) {
    const start = when + note.start;
    const gain = ctx.createGain();
    gain.connect(destination);
    const peak = Math.max(0.0001, note.velocity);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(peak, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + note.duration);

    if (instrument === 'drums') {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.note < 40 ? 120 : 800, start);
      osc.frequency.exponentialRampToValueAtTime(40, start + Math.min(0.2, note.duration));
      osc.connect(gain);
      osc.start(start);
      osc.stop(start + note.duration);
      sources.push(osc);
    } else {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = 440 * Math.pow(2, (note.note - 69) / 12);
      osc.connect(gain);
      osc.start(start);
      osc.stop(start + note.duration);
      sources.push(osc);
    }
  }
  return sources;
}