import { MoodDefinition, MoodId, Track } from '../types/music';

export const MOODS: MoodDefinition[] = [
  {
    id: 'calm',
    label: 'Calm',
    subtitle: 'Slow breaths & soft rooms',
    accentHex: '#C7D6D5',
    surfaceTint: 'rgba(199, 214, 213, 0.14)',
    description: 'Unhurried textures for quiet mornings and winding down.',
    defaultBpm: 68,
    baseChordHz: [196.0, 246.94, 293.66, 369.99],
    ambientPreset: { rain: 0.22, vinyl: 0.12, wind: 0.08, thunder: 0, drone: 0.25 },
  },
  {
    id: 'focus',
    label: 'Focus',
    subtitle: 'Clear margins & steady pulse',
    accentHex: '#E6D5B8',
    surfaceTint: 'rgba(230, 213, 184, 0.14)',
    description: 'Clean tonal minimalism built for reading, writing, and late work.',
    defaultBpm: 84,
    baseChordHz: [174.61, 220.0, 261.63, 329.63],
    ambientPreset: { rain: 0.18, vinyl: 0.25, wind: 0, thunder: 0, drone: 0.18 },
  },
  {
    id: 'melancholic',
    label: 'Melancholic',
    subtitle: 'Rain on glass & old tape',
    accentHex: '#A7B1C2',
    surfaceTint: 'rgba(167, 177, 194, 0.14)',
    description: 'Bittersweet minor harmonies for reflective evenings.',
    defaultBpm: 62,
    baseChordHz: [164.81, 196.0, 246.94, 293.66],
    ambientPreset: { rain: 0.45, vinyl: 0.28, wind: 0.15, thunder: 0.18, drone: 0.12 },
  },
  {
    id: 'nocturne',
    label: 'Nocturne',
    subtitle: 'After midnight stillness',
    accentHex: '#B8B0C9',
    surfaceTint: 'rgba(184, 176, 201, 0.14)',
    description: 'Low-lit resonant chords tuned for 2 a.m. clarity.',
    defaultBpm: 58,
    baseChordHz: [146.83, 174.61, 220.0, 261.63],
    ambientPreset: { rain: 0.14, vinyl: 0.2, wind: 0.22, thunder: 0.15, drone: 0.36 },
  },
  {
    id: 'uplift',
    label: 'Uplift',
    subtitle: 'Warm horizons & open light',
    accentHex: '#E0C19A',
    surfaceTint: 'rgba(224, 193, 154, 0.14)',
    description: 'Brighter suspended intervals that gently lift the room.',
    defaultBpm: 92,
    baseChordHz: [220.0, 277.18, 329.63, 415.3],
    ambientPreset: { rain: 0, vinyl: 0.08, wind: 0.12, thunder: 0, drone: 0.2 },
  },
  {
    id: 'devotion',
    label: 'Devotion',
    subtitle: 'Sacred quiet & hymns',
    accentHex: '#D8C7A8',
    surfaceTint: 'rgba(216, 199, 168, 0.14)',
    description: 'Reverent organ-like warmth for prayer, meditation, and rest.',
    defaultBpm: 60,
    baseChordHz: [130.81, 196.0, 246.94, 329.63],
    ambientPreset: { rain: 0.08, vinyl: 0.12, wind: 0.06, thunder: 0, drone: 0.42 },
  },
  {
    id: 'drift',
    label: 'Drift',
    subtitle: 'Weightless analog air',
    accentHex: '#9EBEC2',
    surfaceTint: 'rgba(158, 190, 194, 0.14)',
    description: 'Slow evolving pads that dissolve the edges of the clock.',
    defaultBpm: 54,
    baseChordHz: [155.56, 196.0, 233.08, 311.13],
    ambientPreset: { rain: 0.1, vinyl: 0.16, wind: 0.34, thunder: 0, drone: 0.3 },
  },
];

export const MOOD_MAP: Record<MoodId, MoodDefinition> = MOODS.reduce((acc, m) => {
  acc[m.id] = m;
  return acc;
}, {} as Record<MoodId, MoodDefinition>);

export const STARTER_TRACKS: Track[] = [
  {
    id: 'starter-quiet-threshold',
    title: 'Quiet Threshold',
    artist: 'the hymn lab',
    album: 'Moods of Life I',
    duration: 210,
    mood: 'calm',
    sourceType: 'starter',
    starterSynthId: 'calm',
    coverColor: '#1E2A2B',
    bpm: 68,
    addedAt: 1735550000001,
    lrcLyrics: `[00:00.00] Soft light resting on the windowsill
[00:12.00] No hurry in the morning air
[00:25.00] Leave the noise beyond the wooden door
[00:40.00] Just listen to the quiet hum
[00:58.00] Slow inhale, hold the stillness close
[01:15.00] Every note arrives right on time
[01:36.00] Unhurried water over smooth gray stone
[01:58.00] Let the heavy shoulders finally drop
[02:22.00] Small rooms can hold a wide horizon
[02:48.00] Stay awhile inside this calm refrain
[03:12.00] Fading gently back to open air`,
  },
  {
    id: 'starter-margin-notes',
    title: 'Margin Notes',
    artist: 'the hymn lab',
    album: 'Moods of Life I',
    duration: 240,
    mood: 'focus',
    sourceType: 'starter',
    starterSynthId: 'focus',
    coverColor: '#2B251B',
    bpm: 84,
    addedAt: 1735550000002,
    lrcLyrics: `[00:00.00] Open notebook, lamp turned softly low
[00:18.00] Lines aligned beneath a steady pulse
[00:38.00] One thought at a time across the page
[01:02.00] Quiet rhythm keeping distractions out
[01:30.00] Amber glow along the desk edge
[02:00.00] Deep work settles like evening dust
[02:32.00] Clear mind, steady hands, unhurried pace
[03:10.00] Everything important stays right here`,
  },
  {
    id: 'starter-rain-on-glass',
    title: 'Rain on Glass',
    artist: 'the hymn lab',
    album: 'After the Commute',
    duration: 195,
    mood: 'melancholic',
    sourceType: 'starter',
    starterSynthId: 'melancholic',
    coverColor: '#1E232B',
    bpm: 62,
    addedAt: 1735550000003,
    lrcLyrics: `[00:00.00] Streetlights bend through silver raindrops
[00:16.00] Echoes of a season slipping past
[00:34.00] Old cassette turning softly in the dark
[00:54.00] Some memories prefer a minor chord
[01:16.00] We carry gentle weight without regret
[01:40.00] Watching window streams race down the pane
[02:06.00] Even blue notes find their way to rest
[02:38.00] Tomorrow waits behind the morning mist`,
  },
  {
    id: 'starter-two-am-room',
    title: 'Two AM Study',
    artist: 'the hymn lab',
    album: 'Nocturnes',
    duration: 225,
    mood: 'nocturne',
    sourceType: 'starter',
    starterSynthId: 'nocturne',
    coverColor: '#221E2B',
    bpm: 58,
    addedAt: 1735550000004,
    lrcLyrics: `[00:00.00] The city lowers all its voices now
[00:22.00] Distant hum beneath the indigo sky
[00:46.00] Vinyl spins inside an empty hall
[01:14.00] Honesty lives best past midnight
[01:42.00] Soft harmonics drifting ceiling-high
[02:16.00] Nothing asked of us until the dawn
[02:54.00] Keep the night lamp burning quietly`,
  },
  {
    id: 'starter-warm-horizon',
    title: 'Warm Horizon',
    artist: 'the hymn lab',
    album: 'Open Windows',
    duration: 185,
    mood: 'uplift',
    sourceType: 'starter',
    starterSynthId: 'uplift',
    coverColor: '#2B2318',
    bpm: 92,
    addedAt: 1735550000005,
    lrcLyrics: `[00:00.00] First pale gold across the quiet ridge
[00:15.00] Windows wide to welcome cooler wind
[00:32.00] Every small beginning feels lighter here
[00:52.00] Gratitude in simple ordinary days
[01:16.00] Open chords dissolving yesterday
[01:42.00] Step out softly into brighter air
[02:18.00] Carry warmth wherever roads may turn`,
  },
  {
    id: 'starter-vesper-hymn',
    title: 'Vesper Hymn',
    artist: 'the hymn lab',
    album: 'Sacred Quiet',
    duration: 255,
    mood: 'devotion',
    sourceType: 'starter',
    starterSynthId: 'devotion',
    coverColor: '#272219',
    bpm: 60,
    addedAt: 1735550000006,
    lrcLyrics: `[00:00.00] Evening falls in quiet symmetry
[00:20.00] Low warm voices resting in the arch
[00:44.00] Peace that lingers past the spoken word
[01:12.00] Candle flicker on unpainted stone
[01:44.00] Lay the anxious hours gently down
[02:18.00] Grace moves softly like the evening tide
[02:56.00] Stillness gathers every scattered thought
[03:32.00] Amen beneath a quiet darkened roof`,
  },
  {
    id: 'starter-salt-air',
    title: 'Salt Air Drift',
    artist: 'the hymn lab',
    album: 'Tape Loops',
    duration: 230,
    mood: 'drift',
    sourceType: 'starter',
    starterSynthId: 'drift',
    coverColor: '#1B2528',
    bpm: 54,
    addedAt: 1735550000007,
    lrcLyrics: `[00:00.00] Tape loop warming slowly in the dark
[00:24.00] Distant tide receding out of view
[00:52.00] Clocks unwind without a single sound
[01:26.00] Soft air turning gently into mist
[02:02.00] Floating weightless past the harbor line
[02:44.00] Only slow horizons left ahead`,
  },
];

export const DEFAULT_PLAYLISTS = [
  {
    id: 'pl-late-night',
    title: 'Late Night Sanctuary',
    description: 'Slow nocturnes and rain-drenched stillness for quiet hours.',
    mood: 'nocturne' as MoodId,
    trackIds: ['starter-two-am-room', 'starter-rain-on-glass', 'starter-salt-air'],
    ambientPreset: { rain: 0.35, vinyl: 0.22, wind: 0.14, thunder: 0.12, drone: 0.26 },
    createdAt: 1735550000010,
    updatedAt: 1735550000010,
  },
  {
    id: 'pl-deep-focus',
    title: 'Quiet Desk Session',
    description: 'Steady tonal minimalism paired with soft vinyl warmth.',
    mood: 'focus' as MoodId,
    trackIds: ['starter-margin-notes', 'starter-quiet-threshold', 'starter-warm-horizon'],
    ambientPreset: { rain: 0.18, vinyl: 0.28, wind: 0, thunder: 0, drone: 0.16 },
    createdAt: 1735550000011,
    updatedAt: 1735550000011,
  },
  {
    id: 'pl-vespers',
    title: 'Vespers & Rest',
    description: 'Unhurried sacred quiet for reflection, gratitude, and sleep.',
    mood: 'devotion' as MoodId,
    trackIds: ['starter-vesper-hymn', 'starter-quiet-threshold', 'starter-rain-on-glass'],
    ambientPreset: { rain: 0.12, vinyl: 0.1, wind: 0.08, thunder: 0, drone: 0.36 },
    createdAt: 1735550000012,
    updatedAt: 1735550000012,
  },
];
