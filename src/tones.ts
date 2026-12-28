// The colours a person can pick in the panel, for a board field or a command. No Node imports: the panel loads this file.
export const TONES = [['blue', 'Blue'], ['green', 'Green'], ['amber', 'Amber'], ['berry', 'Rose'], ['violet', 'Violet'], ['gray', 'Gray']] as const
export type Tone = (typeof TONES)[number][0]
export const isTone = (value: unknown): value is Tone => TONES.some(([tone]) => tone === value)
